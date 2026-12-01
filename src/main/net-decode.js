'use strict';
// OpenCrate 1.6.5 — reads packet captures and decodes what people actually want to know.
// Pure functions (no Electron, no I/O): read pcap / pcapng files written by Windows Packet Monitor
// (pktmon etl2pcap) or tcpdump, decode Ethernet / Linux "any" / raw IP, IPv4/IPv6, TCP/UDP/ICMP,
// and the readable parts of DNS (names and answers), TLS (the server name in the ClientHello)
// and plain HTTP (method, path, Host). Everything is bounds-checked: a malformed packet decodes
// as far as it safely can and never throws.

const MAX_PACKETS = 200000;

// ---------------------------------------------------------------- capture files
/**
 * @param {Buffer} buf
 * @param {{ maxPackets?: number }} [options]
 * @returns {{ ok: boolean, format?: string, packets: { ts: number, linkType: number, data: Buffer, origLen: number }[], truncated?: boolean, message?: string }}
 */
function readCapture(buf, options = {}) {
  const max = Math.max(1, Math.min(options.maxPackets || MAX_PACKETS, MAX_PACKETS));
  if (!Buffer.isBuffer(buf) || buf.length < 24) return { ok: false, packets: [], message: 'The capture file is empty.' };
  const magicLE = buf.readUInt32LE(0);
  if (magicLE === 0x0A0D0D0A) return readPcapng(buf, max);
  if ([0xa1b2c3d4, 0xd4c3b2a1, 0xa1b23c4d, 0x4d3cb2a1].includes(magicLE)) return readPcap(buf, max);
  return { ok: false, packets: [], message: 'This is not a pcap or pcapng capture file.' };
}

function readPcap(buf, max) {
  const m = buf.readUInt32LE(0);
  const le = m === 0xa1b2c3d4 || m === 0xa1b23c4d;
  const nano = m === 0xa1b23c4d || m === 0x4d3cb2a1;
  const u32 = (o) => (le ? buf.readUInt32LE(o) : buf.readUInt32BE(o));
  const linkType = u32(20) & 0xffff;
  const packets = [];
  let off = 24; let truncated = false;
  while (off + 16 <= buf.length) {
    if (packets.length >= max) { truncated = true; break; }
    const sec = u32(off); const frac = u32(off + 4); const incl = u32(off + 8); const orig = u32(off + 12);
    if (incl > 262144 || off + 16 + incl > buf.length) { truncated = off + 16 + incl > buf.length; break; }
    packets.push({ ts: sec * 1000 + (nano ? frac / 1e6 : frac / 1e3), linkType, data: buf.subarray(off + 16, off + 16 + incl), origLen: orig });
    off += 16 + incl;
  }
  return { ok: true, format: 'pcap', packets, truncated };
}

function readPcapng(buf, max) {
  const packets = [];
  let off = 0; let le = true; let ifaces = []; let truncated = false;
  const u16 = (o) => (le ? buf.readUInt16LE(o) : buf.readUInt16BE(o));
  const u32 = (o) => (le ? buf.readUInt32LE(o) : buf.readUInt32BE(o));
  while (off + 12 <= buf.length) {
    if (buf.readUInt32LE(off) === 0x0A0D0D0A) { // section header: its byte-order magic sets the endianness
      if (off + 12 > buf.length) break;
      if (buf.readUInt32LE(off + 8) === 0x1A2B3C4D) le = true;
      else if (buf.readUInt32BE(off + 8) === 0x1A2B3C4D) le = false;
      else return { ok: packets.length > 0, format: 'pcapng', packets, truncated: true, message: 'The capture file is damaged.' };
      ifaces = [];
    }
    const type = u32(off); const total = u32(off + 4);
    if (total < 12 || total % 4 !== 0 || off + total > buf.length) { truncated = true; break; }
    const end = off + total - 4; // body ends before the trailing length
    if (type === 1 && off + 16 <= end) { // interface description
      let unitsPerSecond = 1e6;
      let o = off + 16;
      while (o + 4 <= end) {
        const code = u16(o); const len = u16(o + 2);
        if (code === 0) break;
        if (code === 9 && len >= 1 && o + 4 < end) { const v = buf[o + 4]; unitsPerSecond = v & 0x80 ? 2 ** (v & 0x7f) : 10 ** v; }
        o += 4 + Math.ceil(len / 4) * 4;
      }
      ifaces.push({ linkType: u16(off + 8), unitsPerSecond });
    } else if ((type === 6 || type === 2) && off + 28 <= end) { // enhanced (or obsolete) packet
      if (packets.length >= max) { truncated = true; break; }
      const id = type === 6 ? u32(off + 8) : u16(off + 8);
      const iface = ifaces[id] || { linkType: 1, unitsPerSecond: 1e6 };
      const high = u32(off + 12); const low = u32(off + 16);
      const cap = Math.min(u32(off + 20), end - (off + 28));
      const orig = u32(off + 24);
      const ups = iface.unitsPerSecond;
      packets.push({ ts: (high * (4294967296 / ups) + low / ups) * 1000, linkType: iface.linkType, data: buf.subarray(off + 28, off + 28 + Math.max(0, cap)), origLen: orig });
    } else if (type === 3 && off + 12 <= end) { // simple packet
      if (packets.length >= max) { truncated = true; break; }
      const orig = u32(off + 8); const cap = Math.min(orig, end - (off + 12));
      packets.push({ ts: 0, linkType: (ifaces[0] || { linkType: 1 }).linkType, data: buf.subarray(off + 12, off + 12 + Math.max(0, cap)), origLen: orig });
    }
    off += total;
  }
  return { ok: true, format: 'pcapng', packets, truncated };
}

// ---------------------------------------------------------------- addresses
function ipv4(b, o) { return `${b[o]}.${b[o + 1]}.${b[o + 2]}.${b[o + 3]}`; }
function ipv6(b, o) {
  const parts = []; for (let i = 0; i < 8; i++) parts.push(b.readUInt16BE(o + i * 2));
  if (parts.slice(0, 5).every((p) => p === 0) && parts[5] === 0xffff) return `::ffff:${b[o + 12]}.${b[o + 13]}.${b[o + 14]}.${b[o + 15]}`;
  let bestStart = -1; let bestLen = 0;
  for (let i = 0; i < 8;) {
    if (parts[i] !== 0) { i++; continue; }
    let j = i; while (j < 8 && parts[j] === 0) j++;
    if (j - i > bestLen && j - i > 1) { bestStart = i; bestLen = j - i; }
    i = j;
  }
  const hex = parts.map((p) => p.toString(16));
  if (bestStart < 0) return hex.join(':');
  return `${hex.slice(0, bestStart).join(':')}::${hex.slice(bestStart + bestLen).join(':')}`;
}
function v4num(ip) { const p = String(ip).split('.').map(Number); return p.length === 4 && p.every((x) => Number.isInteger(x) && x >= 0 && x <= 255) ? ((p[0] << 24) >>> 0) + (p[1] << 16) + (p[2] << 8) + p[3] : null; }
function inV4(ip, base, bits) { const n = v4num(ip); const b = v4num(base); if (n === null || b === null) return false; const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0; return ((n & mask) >>> 0) === ((b & mask) >>> 0); }
/** Where an address is: 'loopback' | 'local' | 'multicast' | 'broadcast' | 'unspecified' | 'internet' | 'unknown'. */
function addressScope(ip) {
  const s = String(ip || '').toLowerCase().replace(/%.*$/, '').replace(/^\[|\]$/g, '');
  if (!s) return 'unknown';
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(s); if (mapped) return addressScope(mapped[1]);
  if (s.includes('.')) {
    if (v4num(s) === null) return 'unknown';
    if (s === '0.0.0.0') return 'unspecified';
    if (s === '255.255.255.255') return 'broadcast';
    if (inV4(s, '127.0.0.0', 8)) return 'loopback';
    if (inV4(s, '224.0.0.0', 4)) return 'multicast';
    if (inV4(s, '10.0.0.0', 8) || inV4(s, '172.16.0.0', 12) || inV4(s, '192.168.0.0', 16) || inV4(s, '169.254.0.0', 16) || inV4(s, '100.64.0.0', 10)) return 'local';
    if (/\.255$/.test(s) && (inV4(s, '10.0.0.0', 8) || inV4(s, '172.16.0.0', 12) || inV4(s, '192.168.0.0', 16))) return 'broadcast';
    return 'internet';
  }
  if (!s.includes(':')) return 'unknown';
  if (s === '::') return 'unspecified';
  if (s === '::1') return 'loopback';
  if (/^ff/.test(s)) return 'multicast';
  if (/^fe[89ab]/.test(s) || /^f[cd]/.test(s)) return 'local';
  return 'internet';
}

// ---------------------------------------------------------------- well-known services
const SERVICES = {
  20: 'FTP data', 21: 'FTP', 22: 'SSH', 23: 'Telnet', 25: 'SMTP (mail)', 53: 'DNS', 67: 'DHCP', 68: 'DHCP', 69: 'TFTP', 80: 'HTTP', 110: 'POP3 (mail)',
  123: 'NTP (time)', 135: 'Windows RPC', 137: 'NetBIOS', 138: 'NetBIOS', 139: 'NetBIOS / file sharing', 143: 'IMAP (mail)', 161: 'SNMP', 389: 'LDAP',
  443: 'HTTPS', 445: 'SMB (file sharing)', 465: 'SMTP over TLS', 500: 'IPsec VPN', 514: 'Syslog', 548: 'AFP (file sharing)', 554: 'RTSP (streaming)', 587: 'SMTP (mail)',
  631: 'Printing (IPP)', 853: 'DNS over TLS', 993: 'IMAP over TLS', 995: 'POP3 over TLS', 1194: 'OpenVPN', 1433: 'SQL Server', 1900: 'SSDP (device discovery)',
  3074: 'Xbox Live', 3306: 'MySQL', 3389: 'Remote Desktop', 3478: 'STUN (calls)', 3479: 'STUN (calls)', 4500: 'IPsec VPN', 5060: 'SIP (calls)', 5228: 'Google services',
  5353: 'mDNS (device discovery)', 5355: 'LLMNR (name lookup)', 5432: 'PostgreSQL', 5900: 'VNC (remote desktop)', 6881: 'BitTorrent', 7680: 'Windows Update sharing',
  8008: 'HTTP (alt.)', 8080: 'HTTP (alt.)', 8443: 'HTTPS (alt.)', 9100: 'Printing', 27036: 'Steam', 51820: 'WireGuard VPN'
};
function serviceName(port) {
  const p = Number(port);
  if (SERVICES[p]) return SERVICES[p];
  if (p >= 27015 && p <= 27050) return 'Steam';
  return '';
}
const UNENCRYPTED_PORTS = new Set([20, 21, 23, 80, 110, 143, 8008, 8080]);
const RISKY_LISTEN_PORTS = { 21: 'FTP', 22: 'SSH', 23: 'Telnet', 135: 'Windows RPC', 139: 'NetBIOS / file sharing', 445: 'SMB (file sharing)', 1433: 'SQL Server', 3306: 'MySQL', 3389: 'Remote Desktop', 5432: 'PostgreSQL', 5900: 'VNC (remote desktop)' };

// ---------------------------------------------------------------- application layer
const DNS_TYPES = { 1: 'A', 2: 'NS', 5: 'CNAME', 6: 'SOA', 12: 'PTR', 15: 'MX', 16: 'TXT', 28: 'AAAA', 33: 'SRV', 64: 'SVCB', 65: 'HTTPS', 255: 'ANY' };
function dnsName(b, start, end) {
  const labels = []; let o = start; let jumped = false; let next = -1; let hops = 0;
  while (o < end) {
    const len = b[o];
    if (len === 0) { o += 1; break; }
    if ((len & 0xc0) === 0xc0) {
      if (o + 1 >= end || ++hops > 20) return null;
      const ptr = ((len & 0x3f) << 8) | b[o + 1];
      if (!jumped) next = o + 2;
      jumped = true; o = ptr; continue;
    }
    if ((len & 0xc0) !== 0 || o + 1 + len > end || labels.length > 127) return null;
    labels.push(b.toString('latin1', o + 1, o + 1 + len));
    o += 1 + len;
  }
  const name = labels.join('.').replace(/[^\x21-\x7e]/g, '?');
  return { name: name || '.', next: jumped ? next : o };
}
function parseDns(b, start, end) {
  if (end - start < 12) return null;
  const id = b.readUInt16BE(start); const flags = b.readUInt16BE(start + 2);
  const qd = b.readUInt16BE(start + 4); const an = b.readUInt16BE(start + 6);
  if (qd > 20 || an > 100) return null;
  const msg = b.subarray(start, end); // names compress relative to the message start
  const out = { id, response: Boolean(flags & 0x8000), rcode: flags & 0xf, questions: [], answers: [] };
  let o = 12;
  for (let i = 0; i < qd; i++) {
    const n = dnsName(msg, o, msg.length); if (!n || n.next + 4 > msg.length) return out.questions.length ? out : null;
    out.questions.push({ name: n.name, type: DNS_TYPES[msg.readUInt16BE(n.next)] || String(msg.readUInt16BE(n.next)) });
    o = n.next + 4;
  }
  for (let i = 0; i < an; i++) {
    const n = dnsName(msg, o, msg.length); if (!n || n.next + 10 > msg.length) break;
    const type = msg.readUInt16BE(n.next); const rdlen = msg.readUInt16BE(n.next + 8); const rd = n.next + 10;
    if (rd + rdlen > msg.length) break;
    let data = '';
    if (type === 1 && rdlen === 4) data = ipv4(msg, rd);
    else if (type === 28 && rdlen === 16) data = ipv6(msg, rd);
    else if (type === 5 || type === 12) data = (dnsName(msg, rd, msg.length) || {}).name || '';
    out.answers.push({ name: n.name, type: DNS_TYPES[type] || String(type), data });
    o = rd + rdlen;
  }
  return out;
}
/** The server name a TLS ClientHello asks for (sent in clear text before encryption starts). */
function tlsServerName(b, start, end) {
  if (end - start < 50 || b[start] !== 0x16 || b[start + 1] !== 0x03 || b[start + 5] !== 0x01) return null;
  let o = start + 9 + 2 + 32; // record header (5) + handshake header (4), version, random
  if (o >= end) return null;
  o += 1 + b[o]; // session id
  if (o + 2 > end) return null;
  o += 2 + b.readUInt16BE(o); // cipher suites
  if (o + 1 > end) return null;
  o += 1 + b[o]; // compression methods
  if (o + 2 > end) return null;
  const extEnd = Math.min(end, o + 2 + b.readUInt16BE(o)); o += 2;
  while (o + 4 <= extEnd) {
    const type = b.readUInt16BE(o); const len = b.readUInt16BE(o + 2);
    if (type === 0 && o + 9 <= extEnd) {
      const nameLen = b.readUInt16BE(o + 7);
      if (b[o + 6] === 0 && o + 9 + nameLen <= extEnd && nameLen > 0 && nameLen < 256) return b.toString('latin1', o + 9, o + 9 + nameLen).replace(/[^\x21-\x7e]/g, '?');
      return null;
    }
    o += 4 + len;
  }
  return null;
}
function httpRequest(b, start, end) {
  if (end - start < 16) return null;
  const head = b.toString('latin1', start, Math.min(end, start + 1024));
  const m = /^(GET|POST|PUT|HEAD|DELETE|OPTIONS|PATCH|CONNECT) (\S{1,200}) HTTP\/1\.[01]\r?\n/.exec(head);
  if (!m) return null;
  const host = /\r?\nHost:[ \t]*([^\r\n]{1,255})/i.exec(head);
  return { method: m[1], path: m[2], host: host ? host[1].trim() : '' };
}

// ---------------------------------------------------------------- packets
/** @type {[number, string][]} */
const TCP_FLAGS = [[0x01, 'FIN'], [0x02, 'SYN'], [0x04, 'RST'], [0x08, 'PSH'], [0x10, 'ACK'], [0x20, 'URG']];
/**
 * Decodes one link-layer frame. `full` also returns the layer list for the details view.
 * @param {number} linkType
 * @param {Buffer} d
 * @param {boolean} [full]
 */
function decodePacket(linkType, d, full = false) {
  /** @type {any} */
  const p = { l3: '', proto: '', src: '', dst: '', sport: 0, dport: 0, flags: 0, payload: 0, hint: '' };
  const layers = full ? [] : null;
  let o = 0; let ethertype = -1;
  try {
    if (linkType === 1) { // Ethernet
      if (d.length < 14) return p;
      ethertype = d.readUInt16BE(12); o = 14;
      if (layers) layers.push({ name: 'Ethernet', fields: [['Destination', mac(d, 0)], ['Source', mac(d, 6)]] });
      while ((ethertype === 0x8100 || ethertype === 0x88a8) && d.length >= o + 4) { ethertype = d.readUInt16BE(o + 2); o += 4; }
    } else if (linkType === 113) { // Linux "any" (cooked v1)
      if (d.length < 16) return p;
      const pt = d.readUInt16BE(0); p.hint = pt === 4 ? 'out' : pt === 0 ? 'in' : ''; ethertype = d.readUInt16BE(14); o = 16;
      if (layers) layers.push({ name: 'Linux capture', fields: [['Packet type', ['to this PC', 'broadcast', 'multicast', 'to another host', 'sent by this PC'][pt] || String(pt)]] });
    } else if (linkType === 276) { // Linux "any" (cooked v2)
      if (d.length < 20) return p;
      ethertype = d.readUInt16BE(0); const pt = d[10]; p.hint = pt === 4 ? 'out' : pt === 0 ? 'in' : ''; o = 20;
      if (layers) layers.push({ name: 'Linux capture', fields: [['Packet type', ['to this PC', 'broadcast', 'multicast', 'to another host', 'sent by this PC'][pt] || String(pt)]] });
    } else if (linkType === 0 || linkType === 108) { // loopback
      if (d.length < 4) return p;
      const fam = d.readUInt32LE(0) <= 0xffff ? d.readUInt32LE(0) : d.readUInt32BE(0);
      ethertype = fam === 2 ? 0x0800 : [24, 28, 30, 10, 23].includes(fam) ? 0x86dd : -1; o = 4;
    } else if ([101, 12, 14, 228, 229].includes(linkType)) {
      ethertype = d.length && d[0] >> 4 === 6 ? 0x86dd : 0x0800;
    } else { p.l3 = 'Other'; return full ? { ...p, layers } : p; }

    if (ethertype === 0x0806) { p.l3 = 'ARP'; p.proto = 'ARP'; if (d.length >= o + 28) { p.src = ipv4(d, o + 14); p.dst = ipv4(d, o + 24); p.arpOp = d.readUInt16BE(o + 6); } return full ? { ...p, layers } : p; }
    let proto = -1; let l4 = -1; let l4end = d.length;
    if (ethertype === 0x0800) {
      if (d.length < o + 20 || d[o] >> 4 !== 4) return p;
      const ihl = (d[o] & 15) * 4; const total = d.readUInt16BE(o + 2); const frag = d.readUInt16BE(o + 6) & 0x1fff;
      p.l3 = 'IPv4'; p.src = ipv4(d, o + 12); p.dst = ipv4(d, o + 16); proto = d[o + 9]; p.ttl = d[o + 8];
      l4end = total >= ihl ? Math.min(d.length, o + total) : d.length;
      if (layers) layers.push({ name: 'IPv4', fields: [['Source', p.src], ['Destination', p.dst], ['Time to live', String(p.ttl)], ['Protocol', String(proto)], ['Length', String(total)]] });
      if (frag !== 0) { p.proto = 'IPv4 fragment'; return full ? { ...p, layers } : p; }
      l4 = o + ihl;
    } else if (ethertype === 0x86dd) {
      if (d.length < o + 40) return p;
      p.l3 = 'IPv6'; p.src = ipv6(d, o + 8); p.dst = ipv6(d, o + 24); proto = d[o + 6]; p.ttl = d[o + 7];
      l4end = Math.min(d.length, o + 40 + d.readUInt16BE(o + 4)); l4 = o + 40;
      if (layers) layers.push({ name: 'IPv6', fields: [['Source', p.src], ['Destination', p.dst], ['Hop limit', String(p.ttl)]] });
      for (let i = 0; i < 8 && [0, 43, 60, 44, 51].includes(proto) && l4 + 8 <= l4end; i++) {
        const next = d[l4]; const len = proto === 44 ? 8 : proto === 51 ? (d[l4 + 1] + 2) * 4 : (d[l4 + 1] + 1) * 8;
        proto = next; l4 += len;
      }
    } else { p.l3 = `EtherType 0x${ethertype.toString(16).padStart(4, '0')}`; return full ? { ...p, layers } : p; }

    if (proto === 6 && l4 + 20 <= l4end) {
      p.proto = 'TCP'; p.sport = d.readUInt16BE(l4); p.dport = d.readUInt16BE(l4 + 2);
      const hl = (d[l4 + 12] >> 4) * 4; p.flags = d[l4 + 13];
      const start = l4 + Math.max(20, hl); p.payload = Math.max(0, l4end - start);
      if (layers) layers.push({ name: 'TCP', fields: [['Source port', portLabel(p.sport)], ['Destination port', portLabel(p.dport)], ['Flags', tcpFlags(p.flags) || 'none'], ['Sequence', String(d.readUInt32BE(l4 + 4))], ['Window', String(d.readUInt16BE(l4 + 14))], ['Data', `${p.payload} bytes`]] });
      if (p.payload > 0 && start < d.length) {
        const pend = Math.min(d.length, l4end);
        const sni = tlsServerName(d, start, pend);
        if (sni) { p.sni = sni; if (layers) layers.push({ name: 'TLS', fields: [['Handshake', 'ClientHello (start of an encrypted connection)'], ['Server name', sni]] }); }
        const http = !sni && httpRequest(d, start, pend);
        if (http) { p.http = http; if (layers) layers.push({ name: 'HTTP (not encrypted)', fields: [['Request', `${http.method} ${http.path}`], ['Host', http.host]] }); }
        if (!sni && !http && (p.sport === 53 || p.dport === 53) && pend - start > 14) { p.dns = parseDns(d, start + 2, pend); }
        if (!sni && !http && d[start] === 0x17 && d[start + 1] === 0x03) p.tlsData = true;
      }
    } else if (proto === 17 && l4 + 8 <= l4end) {
      p.proto = 'UDP'; p.sport = d.readUInt16BE(l4); p.dport = d.readUInt16BE(l4 + 2);
      const start = l4 + 8; p.payload = Math.max(0, l4end - start);
      if (layers) layers.push({ name: 'UDP', fields: [['Source port', portLabel(p.sport)], ['Destination port', portLabel(p.dport)], ['Data', `${p.payload} bytes`]] });
      const ports = [p.sport, p.dport];
      if (ports.some((x) => x === 53 || x === 5353 || x === 5355)) p.dns = parseDns(d, start, Math.min(d.length, l4end));
      else if (ports.includes(443) && start < d.length && d[start] & 0x80) p.quic = true;
    } else if ((proto === 1 || proto === 58) && l4 + 4 <= l4end) {
      p.proto = proto === 1 ? 'ICMP' : 'ICMPv6'; p.icmpType = d[l4]; p.icmpCode = d[l4 + 1];
      if (layers) layers.push({ name: p.proto, fields: [['Type', icmpLabel(p.proto, p.icmpType)], ['Code', String(p.icmpCode)]] });
    } else if (proto === 6 || proto === 17) { p.proto = proto === 6 ? 'TCP' : 'UDP'; p.cut = true; // header cut off by the capture size
    } else if (proto >= 0) { p.proto = `IP protocol ${proto}`; }
    if (p.dns && layers) layers.push({ name: 'DNS', fields: [['Kind', p.dns.response ? 'Answer' : 'Lookup'], ...p.dns.questions.map((q) => /** @type {[string,string]} */ (['Name', `${q.name} (${q.type})`])), ...p.dns.answers.slice(0, 12).map((a) => /** @type {[string,string]} */ ([a.type, `${a.name} → ${a.data}`]))] });
    if (p.quic && layers) layers.push({ name: 'QUIC', fields: [['Kind', 'Encrypted web traffic (HTTP/3)']] });
  } catch { /* a malformed packet: keep what was decoded */ }
  return full ? { ...p, layers } : p;
}
function mac(b, o) { return [...b.subarray(o, o + 6)].map((x) => x.toString(16).padStart(2, '0')).join(':'); }
function tcpFlags(f) { return TCP_FLAGS.filter(([bit]) => f & bit).map(([, n]) => n).join(', '); }
function portLabel(port) { const s = serviceName(port); return s ? `${port} (${s})` : String(port); }
function icmpLabel(proto, type) {
  const v4 = { 0: 'Echo reply (ping answer)', 3: 'Destination unreachable', 5: 'Redirect', 8: 'Echo request (ping)', 11: 'Time exceeded' };
  const v6 = { 1: 'Destination unreachable', 2: 'Packet too big', 3: 'Time exceeded', 128: 'Echo request (ping)', 129: 'Echo reply (ping answer)', 133: 'Router solicitation', 134: 'Router advertisement', 135: 'Neighbor solicitation', 136: 'Neighbor advertisement' };
  return (proto === 'ICMP' ? v4 : v6)[type] || String(type);
}

// ---------------------------------------------------------------- summarising a capture
// These work on the compact rows from analyzeCapture (fl = TCP flags, pl = payload bytes).
const isSyn = (r) => r.proto === 'TCP' && Boolean(r.fl & 0x02) && !(r.fl & 0x10);
const isRst = (r) => r.proto === 'TCP' && Boolean(r.fl & 0x04);
const isUnencrypted = (r) => Boolean(r.http) || (r.proto === 'TCP' && r.pl > 0 && (UNENCRYPTED_PORTS.has(r.sp) || UNENCRYPTED_PORTS.has(r.dp)) && !r.sni && !r.tlsData);

/**
 * Turns decoded packets into compact rows with a direction, the app that owns the connection and
 * the domain names learned from DNS answers, TLS server names and HTTP Host headers.
 * @param {{ ts: number, linkType: number, data: Buffer, origLen: number }[]} packets
 * @param {{ localAddresses?: Iterable<string>, socketOwner?: (proto: string, localAddr: string, localPort: number, remoteAddr: string, remotePort: number) => ({ pid: number, name: string } | null) }} [ctx]
 */
function analyzeCapture(packets, ctx = {}) {
  const local = new Set([...(ctx.localAddresses || [])].map((a) => String(a).toLowerCase().replace(/%.*$/, '')));
  const names = new Map(); // ip -> domain
  const rows = [];
  const t0 = packets.length ? packets[0].ts : 0;
  for (let i = 0; i < packets.length; i++) {
    const pk = packets[i];
    const p = decodePacket(pk.linkType, pk.data);
    if (p.dns && p.dns.response) {
      const asked = p.dns.questions[0] && p.dns.questions[0].name;
      for (const a of p.dns.answers) if ((a.type === 'A' || a.type === 'AAAA') && a.data) names.set(a.data.toLowerCase(), asked || a.name);
    }
    const srcLocal = local.has(p.src.toLowerCase()) || addressScope(p.src) === 'loopback';
    const dstLocal = local.has(p.dst.toLowerCase()) || addressScope(p.dst) === 'loopback';
    let dir = p.hint || (srcLocal && !dstLocal ? 'out' : dstLocal && !srcLocal ? 'in' : srcLocal && dstLocal ? 'self' : '');
    if (!dir && p.l3) dir = addressScope(p.dst) === 'multicast' || addressScope(p.dst) === 'broadcast' ? 'in' : 'out';
    const remote = dir === 'in' ? p.src : p.dst;
    if (p.sni) names.set(p.dst.toLowerCase(), p.sni);
    if (p.http && p.http.host) names.set(p.dst.toLowerCase(), p.http.host.replace(/:\d+$/, ''));
    /** @type {any} */
    const row = { i, t: Math.max(0, pk.ts - t0), len: pk.origLen || pk.data.length, l3: p.l3, proto: p.proto, src: p.src, dst: p.dst, sp: p.sport, dp: p.dport, fl: p.flags, pl: p.payload, dir, remote, scope: addressScope(remote) };
    if (p.dns) row.dns = { r: p.dns.response, rc: p.dns.rcode, q: p.dns.questions.slice(0, 2), a: p.dns.answers.filter((a) => a.type === 'A' || a.type === 'AAAA' || a.type === 'CNAME').slice(0, 4) };
    if (p.sni) row.sni = p.sni;
    if (p.http) row.http = p.http;
    if (p.quic) row.quic = true;
    if (p.tlsData) row.tlsData = true;
    if (p.icmpType !== undefined) row.icmp = p.icmpType;
    if (p.arpOp) row.arp = p.arpOp;
    if (ctx.socketOwner && (p.proto === 'TCP' || p.proto === 'UDP') && dir !== '') {
      const lp = dir === 'in' ? p.dport : p.sport; const la = dir === 'in' ? p.dst : p.src;
      const rp = dir === 'in' ? p.sport : p.dport;
      const owner = ctx.socketOwner(p.proto, la, lp, remote, rp);
      if (owner) { row.pid = owner.pid; row.app = owner.name; }
    }
    rows.push(row);
  }
  for (const r of rows) { const n = names.get(String(r.remote).toLowerCase()); if (n) r.domain = n; }
  return { rows, names };
}

function summarize(rows) {
  const apps = new Map(); const dests = new Map(); const protocols = new Map();
  let bytesIn = 0; let bytesOut = 0;
  const findings = { unencrypted: new Map(), incoming: new Map(), resets: 0, dnsServers: new Map(), lookups: new Set(), quic: 0 };
  for (const r of rows) {
    const label = r.quic ? 'QUIC (HTTP/3)' : r.sni || r.tlsData ? 'TLS (encrypted)' : r.dns ? 'DNS' : r.http ? 'HTTP' : r.proto || r.l3 || 'Other';
    protocols.set(label, (protocols.get(label) || 0) + 1);
    if (r.dir === 'self') continue;
    if (r.dir === 'out') bytesOut += r.len; else bytesIn += r.len;
    const appKey = r.app || '';
    const a = apps.get(appKey) || { name: r.app || '', pid: r.pid || 0, packets: 0, up: 0, down: 0, remotes: new Set() };
    a.packets++; if (r.dir === 'out') a.up += r.len; else a.down += r.len;
    if (r.scope === 'internet') a.remotes.add(r.domain || r.remote);
    apps.set(appKey, a);
    if (r.remote && (r.scope === 'internet' || r.scope === 'local')) {
      const key = r.domain || r.remote;
      const d = dests.get(key) || { name: key, ip: r.remote, domain: r.domain || '', scope: r.scope, up: 0, down: 0, apps: new Set(), packets: 0 };
      d.packets++; if (r.dir === 'out') d.up += r.len; else d.down += r.len; if (r.app) d.apps.add(r.app);
      dests.set(key, d);
    }
    if (isUnencrypted(r)) { const k = (r.http && r.http.host) || r.domain || r.remote; const u = findings.unencrypted.get(k) || { name: k, port: r.dir === 'out' ? r.dp : r.sp, app: r.app || '', packets: 0 }; u.packets++; findings.unencrypted.set(k, u); }
    if (isSyn(r) && r.dir === 'in' && r.scope === 'internet') { const k = `${r.remote}|${r.dp}`; const u = findings.incoming.get(k) || { from: r.remote, port: r.dp, service: serviceName(r.dp), count: 0 }; u.count++; findings.incoming.set(k, u); }
    if (isRst(r)) findings.resets++;
    if (r.dns && !r.dns.r && r.dir === 'out' && (r.dp === 53)) { findings.dnsServers.set(r.dst, (findings.dnsServers.get(r.dst) || 0) + 1); for (const q of r.dns.q) findings.lookups.add(q.name); }
    if (r.quic) findings.quic++;
  }
  const appList = [...apps.values()].map((a) => ({ name: a.name, pid: a.pid, packets: a.packets, up: a.up, down: a.down, remotes: [...a.remotes].slice(0, 8), remoteCount: a.remotes.size })).sort((x, y) => (y.up + y.down) - (x.up + x.down));
  const destList = [...dests.values()].map((d) => ({ ...d, apps: [...d.apps].slice(0, 4) })).sort((x, y) => (y.up + y.down) - (x.up + x.down)).slice(0, 40);
  return {
    packets: rows.length, bytesIn, bytesOut, duration: rows.length ? rows[rows.length - 1].t : 0,
    apps: appList.slice(0, 40), destinations: destList,
    protocols: [...protocols.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count),
    findings: {
      unencrypted: [...findings.unencrypted.values()].sort((a, b) => b.packets - a.packets).slice(0, 12),
      incoming: [...findings.incoming.values()].sort((a, b) => b.count - a.count).slice(0, 12),
      resets: findings.resets,
      dnsServers: [...findings.dnsServers.entries()].map(([ip, count]) => ({ ip, count, scope: addressScope(ip) })).sort((a, b) => b.count - a.count).slice(0, 6),
      lookups: findings.lookups.size,
      quic: findings.quic
    }
  };
}

// ---------------------------------------------------------------- the filter box
// Words separated by spaces must all match; "or" (or "|") separates alternatives; "-word", "!word"
// or "not word" negates. Keywords: tcp udp icmp dns http https tls quic arp ipv4 ipv6, in/out,
// internet/local, new (connection starts), reset, unencrypted, lookup; key:value — port: ip: app:
// domain: proto:. Anything else is searched in app, domain, addresses and names.
const PROTO_WORDS = {
  tcp: (r) => r.proto === 'TCP', udp: (r) => r.proto === 'UDP', icmp: (r) => r.proto === 'ICMP' || r.proto === 'ICMPv6', arp: (r) => r.proto === 'ARP',
  dns: (r) => Boolean(r.dns), lookup: (r) => Boolean(r.dns), lookups: (r) => Boolean(r.dns), http: (r) => Boolean(r.http) || ((r.dp === 80 || r.sp === 80) && r.proto === 'TCP'),
  https: (r) => r.proto === 'TCP' && (r.dp === 443 || r.sp === 443) || Boolean(r.quic), tls: (r) => Boolean(r.sni || r.tlsData), quic: (r) => Boolean(r.quic),
  ipv4: (r) => r.l3 === 'IPv4', ipv6: (r) => r.l3 === 'IPv6',
  in: (r) => r.dir === 'in', incoming: (r) => r.dir === 'in', out: (r) => r.dir === 'out', outgoing: (r) => r.dir === 'out',
  internet: (r) => r.scope === 'internet', local: (r) => r.scope === 'local' || r.scope === 'multicast' || r.scope === 'broadcast', lan: (r) => r.scope === 'local',
  new: isSyn, syn: isSyn, start: isSyn, reset: isRst, rst: isRst, unencrypted: isUnencrypted, plain: isUnencrypted
};
function compileFilter(text) {
  const src = String(text || '').trim().slice(0, 300);
  if (!src) return () => true;
  const groups = src.split(/\s+or\s+|\s*\|\|?\s*/i).filter(Boolean).map((group) => {
    const tokens = []; const words = group.match(/"[^"]*"|\S+/g) || [];
    for (let i = 0; i < words.length; i++) {
      let w = words[i].toLowerCase(); let neg = false;
      if ((w === 'not' || w === '!') && i + 1 < words.length) { neg = true; w = words[++i].toLowerCase(); }
      if (w.length > 1 && (w[0] === '-' || w[0] === '!')) { neg = true; w = w.slice(1); }
      w = w.replace(/^"|"$/g, '');
      let test;
      const kv = /^(port|ip|app|domain|host|proto|protocol):(.+)$/.exec(w);
      if (kv) {
        const v = kv[2];
        if (kv[1] === 'port') { const n = Number(v); test = (r) => r.sp === n || r.dp === n; }
        else if (kv[1] === 'ip') test = (r) => r.src.toLowerCase().startsWith(v) || r.dst.toLowerCase().startsWith(v);
        else if (kv[1] === 'app') test = (r) => String(r.app || '').toLowerCase().includes(v);
        else if (kv[1] === 'domain' || kv[1] === 'host') test = (r) => String(r.domain || r.sni || (r.http && r.http.host) || '').toLowerCase().includes(v) || Boolean(r.dns && r.dns.q.some((q) => q.name.toLowerCase().includes(v)));
        else test = PROTO_WORDS[v] || ((r) => String(r.proto).toLowerCase() === v);
      } else if (PROTO_WORDS[w]) test = PROTO_WORDS[w];
      else if (/^\d{1,5}$/.test(w)) { const n = Number(w); test = (r) => r.sp === n || r.dp === n; }
      else test = (r) => `${r.app || ''} ${r.domain || ''} ${r.src} ${r.dst} ${r.sni || ''} ${r.http ? r.http.host : ''} ${r.dns ? r.dns.q.map((q) => q.name).join(' ') : ''} ${serviceName(r.dp)} ${serviceName(r.sp)}`.toLowerCase().includes(w);
      tokens.push(neg ? (r) => !test(r) : test);
    }
    return (r) => tokens.every((t) => t(r));
  });
  return (r) => groups.some((g) => g(r));
}

module.exports = { readCapture, decodePacket, analyzeCapture, summarize, compileFilter, addressScope, serviceName, RISKY_LISTEN_PORTS, parseDns, tlsServerName, httpRequest, ipv6, MAX_PACKETS, isSyn, isRst, isUnencrypted };
