package com.lansia.iot.lansia_iot_app

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.hardware.usb.UsbConstants
import android.hardware.usb.UsbDevice
import android.hardware.usb.UsbDeviceConnection
import android.hardware.usb.UsbEndpoint
import android.hardware.usb.UsbInterface
import android.hardware.usb.UsbManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.EventChannel
import io.flutter.plugin.common.MethodChannel
import java.nio.charset.StandardCharsets
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

class MainActivity : FlutterActivity() {
    companion object {
        private const val METHOD_CHANNEL = "com.lansia.iot/usb_serial"
        private const val EVENT_CHANNEL = "com.lansia.iot/usb_serial_lines"
        private const val ACTION_USB_PERMISSION = "com.lansia.iot.lansia_iot_app.USB_PERMISSION"

        private const val VID_SILABS = 0x10C4 // CP2102 / CP2104
        private const val VID_WCH = 0x1A86    // CH340 / CH341
        private const val VID_FTDI = 0x0403   // FT232
    }

    private val mainHandler = Handler(Looper.getMainLooper())
    private val ioExecutor = Executors.newSingleThreadExecutor()
    private val reading = AtomicBoolean(false)

    private var usbManager: UsbManager? = null
    private var usbConnection: UsbDeviceConnection? = null
    private var usbInterface: UsbInterface? = null
    private var endpointIn: UsbEndpoint? = null
    private var endpointOut: UsbEndpoint? = null
    private var activeDeviceId: Int = -1
    private var activeVendorId: Int = 0
    private var readThread: Thread? = null
    private var eventSink: EventChannel.EventSink? = null
    private var pendingConnectResult: MethodChannel.Result? = null
    private var pendingDeviceId: Int = -1
    private var pendingBaudRate: Int = 115200
    private var receiverRegistered = false

    private val usbReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            when (intent?.action) {
                ACTION_USB_PERMISSION -> {
                    val granted = intent.getBooleanExtra(UsbManager.EXTRA_PERMISSION_GRANTED, false)
                    val res = pendingConnectResult
                    pendingConnectResult = null
                    if (res == null) return
                    if (!granted) {
                        res.error("PERMISSION_DENIED", "Izin akses USB-OTG ditolak oleh pengguna.", null)
                        return
                    }
                    val device = findDeviceById(pendingDeviceId)
                    if (device == null) {
                        res.error("DEVICE_GONE", "Perangkat USB tidak ditemukan lagi.", null)
                        return
                    }
                    openUsbDevice(device, pendingBaudRate, res)
                }

                UsbManager.ACTION_USB_DEVICE_DETACHED -> {
                    val detachedDevice = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                        intent.getParcelableExtra(UsbManager.EXTRA_DEVICE, UsbDevice::class.java)
                    } else {
                        @Suppress("DEPRECATION")
                        intent.getParcelableExtra(UsbManager.EXTRA_DEVICE)
                    }
                    if (detachedDevice == null || activeDeviceId == -1 || detachedDevice.deviceId == activeDeviceId) {
                        closeUsbConnection()
                        emitEvent(mapOf("type" to "detached"))
                    }
                }
            }
        }
    }

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        usbManager = getSystemService(Context.USB_SERVICE) as? UsbManager

        if (!receiverRegistered) {
            val filter = IntentFilter().apply {
                addAction(ACTION_USB_PERMISSION)
                addAction(UsbManager.ACTION_USB_DEVICE_DETACHED)
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                registerReceiver(usbReceiver, filter, Context.RECEIVER_NOT_EXPORTED)
            } else {
                @Suppress("DEPRECATION")
                registerReceiver(usbReceiver, filter)
            }
            receiverRegistered = true
        }

        EventChannel(flutterEngine.dartExecutor.binaryMessenger, EVENT_CHANNEL)
            .setStreamHandler(object : EventChannel.StreamHandler {
                override fun onListen(arguments: Any?, events: EventChannel.EventSink?) {
                    eventSink = events
                }

                override fun onCancel(arguments: Any?) {
                    eventSink = null
                }
            })

        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, METHOD_CHANNEL)
            .setMethodCallHandler { call, result ->
                when (call.method) {
                    "listDevices" -> {
                        val mgr = usbManager
                        if (mgr == null) {
                            result.success(emptyList<Map<String, Any?>>())
                            return@setMethodCallHandler
                        }
                        val devices = mgr.deviceList.values.map { d ->
                            mapOf(
                                "deviceId" to d.deviceId,
                                "vendorId" to d.vendorId,
                                "productId" to d.productId,
                                "deviceName" to d.deviceName,
                                "productName" to (d.productName ?: "USB Serial Device"),
                                "manufacturerName" to (d.manufacturerName ?: "ESP32 USB-UART"),
                            )
                        }
                        result.success(devices)
                    }

                    "connect" -> {
                        val mgr = usbManager
                        if (mgr == null) {
                            result.error("NO_USB_HOST", "Perangkat Android ini tidak mendukung USB Host.", null)
                            return@setMethodCallHandler
                        }
                        val deviceId = call.argument<Int>("deviceId") ?: -1
                        val baudRate = call.argument<Int>("baudRate") ?: 115200
                        val device = if (deviceId >= 0) {
                            findDeviceById(deviceId)
                        } else {
                            mgr.deviceList.values.firstOrNull()
                        }
                        if (device == null) {
                            result.error("NO_DEVICE", "Tidak ada ESP32 USB-OTG yang terdeteksi.", null)
                            return@setMethodCallHandler
                        }
                        if (mgr.hasPermission(device)) {
                            openUsbDevice(device, baudRate, result)
                        } else {
                            pendingConnectResult?.error(
                                "CANCELLED",
                                "Permintaan koneksi USB sebelumnya digantikan.",
                                null
                            )
                            pendingConnectResult = result
                            pendingDeviceId = device.deviceId
                            pendingBaudRate = baudRate
                            val flags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                                PendingIntent.FLAG_MUTABLE
                            } else {
                                0
                            }
                            val permIntent = PendingIntent.getBroadcast(
                                this,
                                0,
                                Intent(ACTION_USB_PERMISSION).setPackage(packageName),
                                flags
                            )
                            mgr.requestPermission(device, permIntent)
                        }
                    }

                    "disconnect" -> {
                        closeUsbConnection()
                        result.success(true)
                    }

                    "writeLine" -> {
                        val line = call.argument<String>("line") ?: ""
                        val conn = usbConnection
                        val outEp = endpointOut
                        if (conn == null || outEp == null) {
                            result.error("NOT_CONNECTED", "USB-OTG belum terhubung.", null)
                            return@setMethodCallHandler
                        }
                        val payload = if (line.endsWith("\n")) line else "$line\n"
                        val bytes = payload.toByteArray(StandardCharsets.UTF_8)
                        ioExecutor.execute {
                            val written = try {
                                conn.bulkTransfer(outEp, bytes, bytes.size, 1500)
                            } catch (_: Exception) {
                                -1
                            }
                            mainHandler.post {
                                if (written >= 0) {
                                    result.success(written)
                                } else {
                                    result.error("WRITE_FAILED", "Gagal mengirim data ke ESP32 via USB.", null)
                                }
                            }
                        }
                    }

                    else -> result.notImplemented()
                }
            }
    }

    private fun findDeviceById(deviceId: Int): UsbDevice? {
        return usbManager?.deviceList?.values?.firstOrNull { it.deviceId == deviceId }
    }

    private fun openUsbDevice(device: UsbDevice, baudRate: Int, result: MethodChannel.Result) {
        closeUsbConnection()
        val mgr = usbManager ?: run {
            result.error("NO_USB_HOST", "USB Manager tidak tersedia.", null)
            return
        }

        // Cari interface yang memiliki endpoint Bulk IN & Bulk OUT
        var chosenIface: UsbInterface? = null
        var inEp: UsbEndpoint? = null
        var outEp: UsbEndpoint? = null
        for (i in 0 until device.interfaceCount) {
            val iface = device.getInterface(i)
            var foundIn: UsbEndpoint? = null
            var foundOut: UsbEndpoint? = null
            for (e in 0 until iface.endpointCount) {
                val ep = iface.getEndpoint(e)
                if (ep.type == UsbConstants.USB_ENDPOINT_XFER_BULK) {
                    if (ep.direction == UsbConstants.USB_DIR_IN) foundIn = ep
                    if (ep.direction == UsbConstants.USB_DIR_OUT) foundOut = ep
                }
            }
            if (foundIn != null && foundOut != null) {
                chosenIface = iface
                inEp = foundIn
                outEp = foundOut
                break
            }
        }

        if (chosenIface == null || inEp == null || outEp == null) {
            result.error("NO_SERIAL_EP", "Endpoint serial Bulk IN/OUT tidak ditemukan pada perangkat USB.", null)
            return
        }

        val conn = mgr.openDevice(device)
        if (conn == null) {
            result.error("OPEN_FAILED", "Gagal membuka koneksi USB ke ESP32.", null)
            return
        }

        if (!conn.claimInterface(chosenIface, true)) {
            conn.close()
            result.error("CLAIM_FAILED", "Gagal mengklaim interface USB serial.", null)
            return
        }

        configureUartChip(conn, device.vendorId, baudRate)

        usbConnection = conn
        usbInterface = chosenIface
        endpointIn = inEp
        endpointOut = outEp
        activeDeviceId = device.deviceId
        activeVendorId = device.vendorId
        startReadLoop(conn, inEp, device.vendorId)

        result.success(
            mapOf(
                "deviceId" to device.deviceId,
                "productName" to (device.productName ?: "ESP32 USB-OTG"),
                "baudRate" to baudRate
            )
        )
    }

    private fun configureUartChip(conn: UsbDeviceConnection, vendorId: Int, baudRate: Int) {
        when (vendorId) {
            VID_SILABS -> {
                // CP210x: IFC_ENABLE (0x00) -> 1, SET_BAUDRATE (0x1E), SET_LINE_CTL (0x03 -> 8N1)
                conn.controlTransfer(0x41, 0x00, 0x0001, 0, null, 0, 500)
                val baudBytes = byteArrayOf(
                    (baudRate and 0xFF).toByte(),
                    ((baudRate ushr 8) and 0xFF).toByte(),
                    ((baudRate ushr 16) and 0xFF).toByte(),
                    ((baudRate ushr 24) and 0xFF).toByte()
                )
                conn.controlTransfer(0x41, 0x1E, 0, 0, baudBytes, 4, 500)
                conn.controlTransfer(0x41, 0x03, 0x0800, 0, null, 0, 500)
                conn.controlTransfer(0x41, 0x07, 0x0300, 0, null, 0, 500)
            }

            VID_WCH -> {
                // CH340 / CH341 init & 115200 baud (8N1)
                conn.controlTransfer(0x40, 0xA1, 0, 0, null, 0, 500)
                conn.controlTransfer(0x40, 0x9A, 0x1312, 0xCC03, null, 0, 500)
                conn.controlTransfer(0x40, 0x9A, 0x0F2C, 0x0008, null, 0, 500)
                conn.controlTransfer(0x40, 0x9A, 0x2518, 0x00C3, null, 0, 500)
                conn.controlTransfer(0x40, 0xA4, 0x00FF, 0, null, 0, 500)
            }

            VID_FTDI -> {
                // FTDI reset + 115200 baud (divisor 26) + 8N1
                conn.controlTransfer(0x40, 0x00, 0x0000, 0, null, 0, 500)
                conn.controlTransfer(0x40, 0x03, 0x001A, 0, null, 0, 500)
                conn.controlTransfer(0x40, 0x04, 0x0008, 0, null, 0, 500)
            }

            else -> {
                // Standard USB CDC-ACM (ESP32-S3 / ESP32-C3 Native USB)
                val lineCoding = byteArrayOf(
                    (baudRate and 0xFF).toByte(),
                    ((baudRate ushr 8) and 0xFF).toByte(),
                    ((baudRate ushr 16) and 0xFF).toByte(),
                    ((baudRate ushr 24) and 0xFF).toByte(),
                    0x00, // 1 stop bit
                    0x00, // no parity
                    0x08  // 8 data bits
                )
                conn.controlTransfer(0x21, 0x20, 0, 0, lineCoding, 7, 500)
                conn.controlTransfer(0x21, 0x22, 0x0003, 0, null, 0, 500)
            }
        }
    }

    private fun startReadLoop(conn: UsbDeviceConnection, inEp: UsbEndpoint, vendorId: Int) {
        reading.set(true)
        val packetSize = if (inEp.maxPacketSize > 2) inEp.maxPacketSize else 64
        val isFtdi = vendorId == VID_FTDI
        val thread = Thread {
            val buf = ByteArray(1024)
            val sb = StringBuilder()
            val cleanBytes = ByteArray(1024)
            while (reading.get()) {
                val len = conn.bulkTransfer(inEp, buf, buf.size, 250)
                if (len > 0) {
                    val chunk = if (isFtdi) {
                        // FTDI menyisipkan 2 byte modem-status di awal setiap paket USB (umumnya 64B)
                        var outIdx = 0
                        var offset = 0
                        while (offset < len) {
                            val end = minOf(offset + packetSize, len)
                            val payloadStart = offset + 2
                            if (payloadStart < end) {
                                val count = end - payloadStart
                                System.arraycopy(buf, payloadStart, cleanBytes, outIdx, count)
                                outIdx += count
                            }
                            offset += packetSize
                        }
                        if (outIdx == 0) continue
                        String(cleanBytes, 0, outIdx, StandardCharsets.UTF_8)
                    } else {
                        String(buf, 0, len, StandardCharsets.UTF_8)
                    }
                    for (ch in chunk) {
                        if (ch == '\r') continue
                        if (ch == '\n') {
                            val line = sb.toString().trim()
                            sb.setLength(0)
                            if (line.isNotEmpty()) {
                                emitEvent(mapOf("type" to "line", "data" to line))
                            }
                        } else if (sb.length < 4096) {
                            sb.append(ch)
                        } else {
                            sb.setLength(0)
                        }
                    }
                }
            }
        }
        thread.isDaemon = true
        thread.start()
        readThread = thread
    }

    private fun emitEvent(event: Map<String, Any>) {
        mainHandler.post {
            eventSink?.success(event)
        }
    }

    private fun closeUsbConnection() {
        reading.set(false)
        try {
            readThread?.join(350)
        } catch (_: InterruptedException) {
        }
        readThread = null
        try {
            usbInterface?.let { usbConnection?.releaseInterface(it) }
        } catch (_: Exception) {
        }
        try {
            usbConnection?.close()
        } catch (_: Exception) {
        }
        usbInterface = null
        usbConnection = null
        endpointIn = null
        endpointOut = null
        activeDeviceId = -1
        activeVendorId = 0
    }

    override fun onDestroy() {
        closeUsbConnection()
        ioExecutor.shutdownNow()
        if (receiverRegistered) {
            try {
                unregisterReceiver(usbReceiver)
            } catch (_: Exception) {
            }
            receiverRegistered = false
        }
        super.onDestroy()
    }
}
