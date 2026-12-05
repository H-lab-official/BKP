"""Build and send ArtDmx frames over IPv4 UDP."""

from ipaddress import IPv4Address
import socket
import struct


ARTNET_PORT = 6454
DMX_SLOTS = 512
RGB_PIXELS = 170


def bounded_int(text, low, high, name):
    try:
        value = int(text)
    except ValueError:
        raise ValueError(f"{name} ต้องเป็นจำนวนเต็ม {low}–{high}") from None
    if not low <= value <= high:
        raise ValueError(f"{name} ต้องอยู่ในช่วง {low}–{high}")
    return value


def destination_ip(text):
    try:
        address = IPv4Address(text.strip())
    except ValueError:
        raise ValueError("กรอก IPv4 ของอุปกรณ์ปลายทาง เช่น 192.168.1.50") from None
    if address.is_unspecified or address.is_multicast or int(address) == 0xFFFFFFFF:
        raise ValueError("ใช้ IPv4 ปลายทางแบบ Unicast")
    return str(address)


def make_frame(first, last, values):
    """Return a full DMX frame with one value or three RGB values per item."""
    width = len(values)
    if width not in (1, 3) or not 1 <= first <= last <= DMX_SLOTS // width:
        raise ValueError("ช่วง DMX หรือ RGB ไม่ถูกต้อง")
    return (
        bytes((first - 1) * width)
        + bytes(values) * (last - first + 1)
        + bytes(DMX_SLOTS - last * width)
    )


def encode_artdmx(universe, sequence, frame):
    if not 0 <= universe <= 32767 or not 1 <= sequence <= 255 or len(frame) != DMX_SLOTS:
        raise ValueError("ArtDmx requires a 15-bit Port-Address, sequence 1–255 and 512 slots")
    return (
        b"Art-Net\x00\x00\x50\x00\x0e"
        + bytes((sequence, 0))
        + struct.pack("<H", universe)
        + struct.pack(">H", len(frame))
        + frame
    )


class ArtNetSender:
    def __init__(self, ip, port=ARTNET_PORT, *, source_port=ARTNET_PORT):
        self.destination = (destination_ip(ip), port)
        udp = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        try:
            udp.bind(("", source_port))
            udp.setblocking(False)
        except OSError:
            udp.close()
            raise
        self.socket = udp
        self.sequence = 1

    def send(self, universes, frame):
        for universe in universes:
            packet = encode_artdmx(universe, self.sequence, frame)
            self.socket.sendto(packet, self.destination)
        self.sequence = self.sequence % 255 + 1

    def close(self):
        self.socket.close()


def loopback_test():
    """Verify real UDP delivery and independently inspect the received bytes."""
    ip = "127.0.0.1"
    cases = (
        (1, (0, 260), make_frame(170, 170, (17, 31, 57)), bytes(507) + b"\x11\x1f\x39\x00\x00"),
        (2, (0, 260), make_frame(511, 512, (255,)), bytes(510) + b"\xff\xff"),
        (3, (0, 260), bytes(512), bytes(512)),
    )
    count = 0
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as receiver:
        receiver.bind((ip, 0))
        receiver.settimeout(0.35)
        sender = ArtNetSender(ip, receiver.getsockname()[1], source_port=0)
        try:
            for sequence, universes, frame, expected in cases:
                sender.send(universes, frame)
                for universe in universes:
                    packet, _ = receiver.recvfrom(1024)
                    valid = (
                        packet[:12] == b"Art-Net\x00\x00\x50\x00\x0e"
                        and packet[12:14] == bytes((sequence, 0))
                        and int.from_bytes(packet[14:16], "little") == universe
                        and packet[16:18] == b"\x02\x00"
                        and packet[18:] == expected
                    )
                    if not valid:
                        raise ValueError(f"แพ็กเก็ตทดสอบผิดพลาดที่ Port-Address {universe}")
                    count += 1
        finally:
            sender.close()
    return count
