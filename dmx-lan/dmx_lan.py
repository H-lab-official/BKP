"""Standalone DMX LAN sender. Run with Python 3 and Tk."""

import argparse
from queue import Empty, SimpleQueue
from threading import Thread
import tkinter as tk
from tkinter import simpledialog, ttk

from artnet import (
    ARTNET_PORT, DMX_SLOTS, RGB_PIXELS, ArtNetSender,
    bounded_int, destination_ip, loopback_test, make_frame,
)
from discovery import discover, wired_network


RGB_MODE = "RGB Pixels"
DMX_MODE = "DMX Slots"
BLUEBOX = "Bluebox"
H8 = "H8"
FRAME_PERIOD_MS = 40


class DmxWindow:
    def __init__(self, root):
        self.root = root
        self.sender = None
        self.timer = None
        self.universes = ()
        self.frame = bytes(DMX_SLOTS)
        self.target_controls = []
        self.device = tk.StringVar(value=BLUEBOX)
        self.ips = {device: tk.StringVar() for device in (BLUEBOX, H8)}
        self.bluebox_address = tk.StringVar()
        self.discovery_running = False
        self.discovery_network = None
        self.discovery_choices = []
        self.mode = tk.StringVar(value=RGB_MODE)
        self.first = tk.StringVar(value="1")
        self.last = tk.StringVar(value="1")
        self.red = tk.StringVar(value="0")
        self.green = tk.StringVar(value="0")
        self.blue = tk.StringVar(value="0")
        self.value = tk.StringVar(value="0")
        self.ports = []
        self.status = tk.StringVar(value="หยุดส่ง")

        root.title("DMX ผ่าน LAN")
        root.minsize(495, 410)
        root.protocol("WM_DELETE_WINDOW", self.close)
        content = ttk.Frame(root, padding=16)
        content.pack(fill="both", expand=True)

        target = ttk.LabelFrame(content, text="ปลายทาง LAN · Art-Net", padding=10)
        target.pack(fill="x")
        ttk.Label(target, text="อุปกรณ์").grid(row=0, column=0, sticky="w")
        device = ttk.Combobox(
            target, textvariable=self.device, values=(BLUEBOX, H8), state="readonly", width=12,
        )
        device.grid(row=0, column=1, padx=(7, 10), pady=(0, 6), sticky="w")
        device.bind("<<ComboboxSelected>>", lambda _: self.update_device())
        self.ip_label = ttk.Label(target)
        self.ip_label.grid(row=1, column=0, sticky="w")
        self.ip_entry = ttk.Entry(target, width=19)
        self.ip_entry.grid(row=1, column=1, padx=(7, 10), sticky="w")
        ttk.Label(target, text=f"UDP {ARTNET_PORT} · Unicast").grid(row=1, column=2, sticky="w")
        self.bluebox_route = ttk.Frame(target)
        self.bluebox_route.grid(row=2, column=0, columnspan=3, pady=(8, 0), sticky="w")
        bluebox_address_entry = self.field(
            self.bluebox_route, "Port-Address (0–32767)", self.bluebox_address, 0, 0,
        )
        ttk.Label(self.bluebox_route, text="LAN → Bluebox DMX Out → Controller").grid(
            row=1, column=0, columnspan=2, sticky="w",
        )
        self.discover_button = ttk.Button(
            self.bluebox_route, text="ค้นหา Bluebox บน LAN", command=self.discover_bluebox,
        )
        self.discover_button.grid(row=0, column=2, padx=(6, 0), sticky="w")
        self.discovered = ttk.Combobox(self.bluebox_route, state="readonly", width=39)
        self.discovered.grid(row=2, column=0, columnspan=3, pady=(5, 0), sticky="ew")
        self.discovered.grid_remove()
        self.discovered.bind("<<ComboboxSelected>>", self.use_discovered_output)

        self.h8_route = ttk.Frame(target)
        self.h8_route.grid(row=2, column=0, columnspan=3, pady=(8, 0), sticky="w")
        ttk.Label(self.h8_route, text="พอร์ต H8").grid(row=0, column=0, sticky="w")
        ttk.Label(self.h8_route, text="Port-Address (0–32767)").grid(
            row=0, column=1, padx=(7, 0), sticky="w",
        )
        self.target_controls.extend((device, self.ip_entry, bluebox_address_entry, self.discovered))
        for port in range(1, 7):
            enabled = tk.BooleanVar()
            address = tk.StringVar()
            self.ports.append((port, enabled, address))
            select_port = ttk.Checkbutton(self.h8_route, text=f"P{port}", variable=enabled)
            select_port.grid(row=port, column=0, sticky="w")
            address_entry = ttk.Entry(self.h8_route, textvariable=address, width=10)
            address_entry.grid(row=port, column=1, padx=(7, 10), pady=2, sticky="w")
            self.target_controls.extend((select_port, address_entry))
        self.update_device()

        data = ttk.LabelFrame(content, text="ค่าที่ส่ง", padding=10)
        data.pack(fill="x", pady=10)
        mode_select = ttk.Combobox(data, textvariable=self.mode, values=(RGB_MODE, DMX_MODE),
                                   state="readonly", width=13)
        mode_select.grid(row=0, column=0, columnspan=2, sticky="w")
        mode_select.bind("<<ComboboxSelected>>", lambda _: self.update_mode())
        self.field(data, "จาก", self.first, 0, 2)
        self.field(data, "ถึง", self.last, 0, 4)
        self.rgb_controls = ttk.Frame(data)
        self.rgb_controls.grid(row=1, column=0, columnspan=6, sticky="w")
        self.field(self.rgb_controls, "R", self.red, 0, 0)
        self.field(self.rgb_controls, "G", self.green, 0, 2)
        self.field(self.rgb_controls, "B", self.blue, 0, 4)
        self.dmx_controls = ttk.Frame(data)
        self.dmx_controls.grid(row=1, column=0, columnspan=6, sticky="w")
        self.field(self.dmx_controls, "ค่า", self.value, 0, 0)
        self.range_hint = ttk.Label(data)
        self.range_hint.grid(row=2, column=0, columnspan=6, pady=(4, 0), sticky="w")
        self.update_mode()

        actions = ttk.Frame(content)
        actions.pack(fill="x")
        self.start_button = ttk.Button(actions, text="เริ่มส่ง LAN", command=self.start)
        self.update_button = ttk.Button(actions, text="อัปเดตค่า", command=self.apply_values)
        self.blackout_button = ttk.Button(actions, text="ดับไฟ", command=self.blackout)
        self.stop_button = ttk.Button(actions, text="หยุดส่ง", command=self.stop)
        for button in (self.start_button, self.update_button, self.blackout_button, self.stop_button):
            button.pack(side="left", padx=(0, 6))

        ttk.Button(content, text="ทดสอบ UDP ในเครื่อง", command=self.test).pack(anchor="w", pady=8)
        ttk.Label(content, textvariable=self.status, wraplength=460).pack(fill="x", anchor="w")
        self.update_controls()
        self.ip_entry.focus_set()

    @staticmethod
    def field(parent, label, variable, row, column):
        ttk.Label(parent, text=label).grid(row=row, column=column, pady=4, sticky="w")
        entry = ttk.Entry(parent, textvariable=variable, width=6)
        entry.grid(row=row, column=column + 1, padx=(5, 10), sticky="w")
        return entry

    def update_device(self):
        device = self.device.get()
        self.ip_label.configure(text=f"IPv4 ของ {device}")
        self.ip_entry.configure(textvariable=self.ips[device])
        show, hide = (
            (self.bluebox_route, self.h8_route) if device == BLUEBOX
            else (self.h8_route, self.bluebox_route)
        )
        hide.grid_remove()
        show.grid()

    def update_mode(self):
        if self.mode.get() == RGB_MODE:
            self.dmx_controls.grid_remove()
            self.rgb_controls.grid()
            self.range_hint.configure(text="Pixel 1–170 · 3 สล็อตต่อ Pixel · ค่า 0–255")
        else:
            self.rgb_controls.grid_remove()
            self.dmx_controls.grid()
            self.range_hint.configure(text="สล็อต 1–512 · ค่า 0–255")

    def parse_frame(self):
        rgb = self.mode.get() == RGB_MODE
        limit = RGB_PIXELS if rgb else DMX_SLOTS
        first = bounded_int(self.first.get(), 1, limit, "จาก")
        last = bounded_int(self.last.get(), first, limit, "ถึง")
        inputs = (("R", self.red), ("G", self.green), ("B", self.blue)) if rgb else (("ค่า", self.value),)
        values = tuple(bounded_int(variable.get(), 0, 255, label) for label, variable in inputs)
        description = f"{self.mode.get()} {first}–{last} · {' / '.join(map(str, values))}"
        return make_frame(first, last, values), description

    def update_controls(self):
        active = self.sender is not None
        unavailable = active or self.discovery_running
        for control in (self.start_button, self.discover_button):
            control.state(["disabled" if unavailable else "!disabled"])
        for control in (self.update_button, self.blackout_button, self.stop_button):
            control.state(["!disabled" if active else "disabled"])
        for control in self.target_controls:
            control.state(["disabled" if active else "!disabled"])

    def start(self):
        if self.sender is not None or self.discovery_running:
            return
        try:
            device = self.device.get()
            ip = destination_ip(self.ips[device].get())
            if device == BLUEBOX:
                address = bounded_int(self.bluebox_address.get(), 0, 32767, "Port-Address ของ Bluebox")
                routes = [(f"Port-Address {address}", address)]
            else:
                ports = [
                    (port, bounded_int(address.get(), 0, 32767, f"Port-Address ของ P{port}"))
                    for port, enabled, address in self.ports if enabled.get()
                ]
                if not ports:
                    raise ValueError("เลือกพอร์ต H8 ที่จะส่งอย่างน้อยหนึ่งพอร์ต")
                routes = [(f"P{port} → {address}", address) for port, address in ports]
            self.frame, description = self.parse_frame()
            self.sender = ArtNetSender(ip)
        except (ValueError, OSError) as error:
            self.status.set(str(error))
            return

        self.universes = tuple(dict.fromkeys(address for _, address in routes))
        self.target = f"{device} {ip} · " + ", ".join(label for label, _ in routes)
        self.update_controls()
        self.status.set(f"กำลังส่ง {self.target} · {description}")
        self.send_tick()

    def apply_values(self):
        try:
            self.frame, description = self.parse_frame()
            self.status.set(f"กำลังส่ง {self.target} · {description}")
        except ValueError as error:
            self.status.set(f"{error} · ยังส่งค่าเดิม")

    def blackout(self):
        self.frame = bytes(DMX_SLOTS)
        self.status.set(f"กำลังส่งค่าดับไฟ {self.target} · ทุกสล็อตเป็น 0")

    def send_tick(self):
        self.timer = None
        try:
            self.sender.send(self.universes, self.frame)
        except OSError as error:
            self.stop()
            self.status.set(f"ส่ง UDP ไม่สำเร็จและหยุดแล้ว · {error}")
            return
        self.timer = self.root.after(FRAME_PERIOD_MS, self.send_tick)

    def stop(self):
        if self.timer is not None:
            self.root.after_cancel(self.timer)
            self.timer = None
        if self.sender is not None:
            self.sender.close()
            self.sender = None
        self.update_controls()
        self.status.set("หยุดส่ง · สถานะไฟขึ้นกับค่าล่าสุดและการตั้งค่าของอุปกรณ์")

    def close(self):
        self.stop()
        self.root.destroy()

    def test(self):
        try:
            self.status.set(f"รับแพ็กเก็ตทดสอบในเครื่องครบ {loopback_test()} แพ็กเก็ต")
        except (ValueError, OSError) as error:
            self.status.set(f"ทดสอบ UDP ไม่สำเร็จ · {error}")

    def discover_bluebox(self):
        if self.discovery_network is None:
            self.discovery_network = wired_network()
        network = simpledialog.askstring(
            "ค้นหา Bluebox บน LAN",
            "IPv4 และ Prefix ของพอร์ต LAN บนคอม เช่น 192.168.3.200/24",
            initialvalue=self.discovery_network, parent=self.root,
        )
        if network is None:
            return

        self.discovery_network = network.strip()
        self.discovery_running = True
        self.discovered.grid_remove()
        self.status.set(f"กำลังค้นหา Art-Net ที่ LAN {self.discovery_network}")
        self.update_controls()

        results = SimpleQueue()

        def search():
            try:
                results.put(discover(network.strip()))
            except (OSError, ValueError) as error:
                results.put(error)

        Thread(target=search, daemon=True).start()
        self.receive_discovery(results)

    def receive_discovery(self, results):
        try:
            nodes = results.get_nowait()
        except Empty:
            self.root.after(75, self.receive_discovery, results)
            return

        self.discovery_running = False
        self.update_controls()
        if isinstance(nodes, Exception):
            self.status.set(f"ค้นหา Art-Net ไม่สำเร็จ · {nodes}")
            return

        self.discovery_choices = [(node, port, address) for node in nodes for port, address in node.outputs]
        if not self.discovery_choices:
            self.status.set(
                "พบอุปกรณ์ Art-Net แต่ไม่มีช่อง DMX Out ที่รายงานให้ใช้กับ Art-Net"
                if nodes else f"ไม่มี ArtPollReply ที่ LAN {self.discovery_network}"
            )
            return

        self.discovered.configure(values=[
            f"{node.ip} · {node.name} · DMX{port} → {address}"
            for node, port, address in self.discovery_choices
        ])
        self.discovered.set("เลือก IP และช่อง DMX ที่ต่อกับ Controller")
        self.discovered.grid()
        self.status.set("พบอุปกรณ์ Art-Net · เลือกช่อง DMX ที่ต่อกับ Controller")

    def use_discovered_output(self, _event):
        index = self.discovered.current()
        if index < 0:
            return
        node, port, address = self.discovery_choices[index]
        self.ips[BLUEBOX].set(node.ip)
        self.bluebox_address.set(str(address))
        self.status.set(f"เลือก {node.ip} · DMX{port} · Port-Address {address}")


def main():
    parser = argparse.ArgumentParser(description="Send DMX over LAN to Bluebox or H8")
    parser.add_argument("--self-test", action="store_true", help="verify ArtDmx packets over loopback")
    parser.add_argument("--discover", metavar="IP/PREFIX", help="read Art-Net node settings over LAN")
    args = parser.parse_args()
    if args.self_test:
        print(f"Verified {loopback_test()} ArtDmx UDP packets on 127.0.0.1")
        return
    if args.discover:
        try:
            nodes = discover(args.discover)
        except (OSError, ValueError) as error:
            parser.exit(1, f"{error}\n")
        for node in nodes:
            outputs = ", ".join(f"DMX{port}={address}" for port, address in node.outputs)
            print(f"{node.ip} {node.name} (bind {node.bind_index}): {outputs or 'no Art-Net DMX outputs'}")
        if not nodes:
            print(f"No ArtPollReply on {args.discover}")
        return
    root = tk.Tk()
    DmxWindow(root)
    root.mainloop()


if __name__ == "__main__":
    main()
