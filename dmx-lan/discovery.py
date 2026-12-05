"""Read the device and DMX output addresses reported by ArtPollReply."""

from dataclasses import dataclass
from ipaddress import IPv4Interface
import json
import socket
import subprocess
from time import monotonic

from artnet import ARTNET_PORT


ARTPOLL = b"Art-Net\x00\x00\x20\x00\x0e\x00\x10" + bytes(8)
ARTPOLL_REPLY = b"Art-Net\x00\x00\x21"


@dataclass(frozen=True)
class NodeReply:
    ip: str
    name: str
    bind_index: int
    outputs: tuple[tuple[int, int], ...]


def parse_reply(packet, ip):
    if len(packet) < 207 or not packet.startswith(ARTPOLL_REPLY):
        return None
    # Style 0 is a node with physical DMX ports.
    if packet[200] != 0:
        return None
    bind_index = max(1, packet[211]) if len(packet) > 211 else 1
    port_count = min(4, packet[173])
    port_base = (bind_index - 1) * port_count
    network_bits = (packet[18] & 0x7F) << 8 | (packet[19] & 0x0F) << 4
    outputs = tuple(
        (port_base + port + 1, network_bits | (packet[190 + port] & 0x0F))
        for port in range(port_count)
        if (packet[174 + port] & 0xBF) == 0x80 and not (packet[182 + port] & 1)
    )
    name = packet[26:44].split(b"\0", 1)[0].decode("ascii", "replace").strip()
    return NodeReply(ip, name or "Art-Net node", bind_index, outputs)


def discover(interface, *, port=ARTNET_PORT, timeout=3.0):
    local = IPv4Interface(interface)
    if local.network.prefixlen > 30 or local.ip in (local.network.network_address,
                                                     local.network.broadcast_address):
        raise ValueError("ใส่ IPv4 ของพอร์ต LAN และ Prefix ที่มี Broadcast เช่น 192.168.3.200/24")
    nodes = {}
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as udp:
        udp.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)
        udp.bind((str(local.ip), port))
        udp.sendto(ARTPOLL, (str(local.network.broadcast_address), port))
        deadline = monotonic() + timeout
        while (remaining := deadline - monotonic()) > 0:
            udp.settimeout(remaining)
            try:
                packet, (ip, _) = udp.recvfrom(2048)
            except TimeoutError:
                break
            node = parse_reply(packet, ip)
            if node is not None:
                nodes[(node.ip, node.bind_index)] = node
    return sorted(nodes.values(), key=lambda node: (node.ip, node.bind_index))


def wired_network():
    """Suggest an active Windows Ethernet address for the discovery dialog."""
    script = """
    $addresses = Get-NetAdapter -Physical |
        Where-Object { $_.Status -eq 'Up' -and $_.MediaType -eq '802.3' } |
        Get-NetIPAddress -AddressFamily IPv4 |
        Where-Object { $_.AddressState -eq 'Preferred' -and $_.PrefixLength -le 30 } |
        Select-Object IPAddress, PrefixLength
    ConvertTo-Json -InputObject @($addresses) -Compress
    """
    try:
        output = subprocess.check_output(
            ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", script],
            text=True, timeout=3, stderr=subprocess.DEVNULL,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        addresses = json.loads(output)
    except (OSError, ValueError, subprocess.SubprocessError):
        return ""
    if addresses:
        address = addresses[0]
        return f"{address['IPAddress']}/{address['PrefixLength']}"
    return ""
