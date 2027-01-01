/**
 * Minimal strict TypeScript declarations for the W3C Web Serial API
 * (supported in Chromium-based browsers: Google Chrome & Microsoft Edge 89+).
 * Keeps `navigator.serial` optional so callers must feature-detect safely.
 */

interface SerialOptions {
  baudRate: number;
  dataBits?: 7 | 8;
  stopBits?: 1 | 2;
  parity?: 'none' | 'even' | 'odd';
  bufferSize?: number;
  flowControl?: 'none' | 'hardware';
}

interface SerialPortFilter {
  usbVendorId?: number;
  usbProductId?: number;
}

interface SerialPortRequestOptions {
  filters?: SerialPortFilter[];
}

interface SerialPortInfo {
  usbVendorId?: number;
  usbProductId?: number;
}

interface SerialPort extends EventTarget {
  readonly readable: ReadableStream<Uint8Array> | null;
  readonly writable: WritableStream<Uint8Array> | null;
  open(options: SerialOptions): Promise<void>;
  close(): Promise<void>;
  getInfo(): SerialPortInfo;
  forget?(): Promise<void>;
  onconnect: ((this: SerialPort, ev: Event) => unknown) | null;
  ondisconnect: ((this: SerialPort, ev: Event) => unknown) | null;
}

interface Serial extends EventTarget {
  getPorts(): Promise<SerialPort[]>;
  requestPort(options?: SerialPortRequestOptions): Promise<SerialPort>;
  onconnect: ((this: Serial, ev: Event) => unknown) | null;
  ondisconnect: ((this: Serial, ev: Event) => unknown) | null;
}

interface Navigator {
  readonly serial?: Serial;
}
