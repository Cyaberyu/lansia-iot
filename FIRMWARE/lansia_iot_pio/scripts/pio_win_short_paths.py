"""
PlatformIO post-script for Windows: prevents `xtensa-esp32-elf-g++: CreateProcess: No such file or directory`
when multiple Arduino-ESP32 framework versions coexist (adding `@3.20017...+sha...` to the package path)
and push the GCC -> cc1plus command line past Windows's 32,767-character CreateProcess limit.

Creates a short project-local NTFS junction `.pio/fw` pointing to the active framework package directory
and rewrites CPPPATH entries in both `env` and `projenv` to `.pio/fw/...`. No-op on non-Windows hosts.
"""
import os
import subprocess

Import("env", "projenv")


def shorten_framework_includes():
    if os.name != "nt":
        return

    # Jangan pakai prefix SCons '#' saat PlatformIO men-generate .vscode/c_cpp_properties.json (idedata),
    # agar IntelliSense VS Code mendapat path header valid tanpa warning/squiggles!
    if "idedata" in COMMAND_LINE_TARGETS:
        return

    platform = env.PioPlatform()
    fw_dir = platform.get_package_dir("framework-arduinoespressif32")
    if not fw_dir or not os.path.isdir(fw_dir):
        return

    project_dir = env.subst("$PROJECT_DIR")
    pio_dir = os.path.join(project_dir, ".pio")
    os.makedirs(pio_dir, exist_ok=True)
    link_path = os.path.join(pio_dir, "fw")

    fw_norm = os.path.normpath(os.path.abspath(fw_dir))

    needs_create = True
    if os.path.exists(link_path):
        try:
            current_target = os.path.normpath(os.path.realpath(link_path))
            if current_target.lower() == fw_norm.lower():
                needs_create = False
            else:
                subprocess.run(
                    f'rmdir "{link_path}"',
                    shell=True,
                    check=False,
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                )
        except OSError:
            pass

    if needs_create:
        subprocess.run(
            f'mklink /J "{link_path}" "{fw_norm}"',
            shell=True,
            check=False,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )

    # Verify the junction actually exposes Arduino.h before rewriting CPPPATH
    if not os.path.isfile(os.path.join(link_path, "cores", "esp32", "Arduino.h")):
        return

    fw_lower = fw_norm.lower()
    fw_prefix = fw_lower + os.sep

    def rewrite_env(target_env):
        if "CPPPATH" not in target_env:
            return
        new_items = []
        for item in target_env["CPPPATH"]:
            raw = target_env.subst(str(item))
            norm = os.path.normpath(raw)
            norm_lower = norm.lower()
            if norm_lower == fw_lower:
                new_items.append("#.pio/fw")
            elif norm_lower.startswith(fw_prefix):
                rel = norm[len(fw_norm) + 1 :].replace("\\", "/")
                new_items.append("#.pio/fw/" + rel)
            else:
                new_items.append(item)
        target_env.Replace(CPPPATH=new_items)

    rewrite_env(env)
    rewrite_env(projenv)


shorten_framework_includes()
