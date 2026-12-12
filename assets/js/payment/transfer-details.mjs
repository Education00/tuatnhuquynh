function tlv(s) {
  const out = new Map()
  for (let i = 0; i < s.length;) {
    const id = s.slice(i, i + 2),
      n = s.slice(i + 2, i + 4)
    if (!/^\d{2}$/.test(id) || !/^\d{2}$/.test(n) || out.has(id) || i + 4 + Number(n) > s.length)
      throw Error('malformed')
    out.set(id, s.slice(i + 4, i + 4 + Number(n)))
    i += 4 + Number(n)
  }
  return out
}
function crc16(text) {
  let crc = 0xffff
  for (const d of new TextEncoder().encode(text)) {
    crc ^= d << 8
    for (let j = 0; j < 8; j++) crc = ((crc << 1) ^ (crc & 0x8000 ? 0x1021 : 0)) & 0xffff
  }
  return crc.toString(16).toUpperCase().padStart(4, '0')
}
export function legacyVietQR(qr, amount) {
  try {
    if (
      typeof qr !== 'string' ||
      qr.length > 1024 ||
      !/^6304[0-9A-F]{4}$/i.test(qr.slice(-8)) ||
      crc16(qr.slice(0, -4)) !== qr.slice(-4).toUpperCase()
    )
      return {}
    const data = tlv(qr)
    if (data.get('53') !== '704' || data.get('58') !== 'VN' || Number(data.get('54')) !== amount) return {}
    const group = tlv(data.get('38') || '')
    if (group.get('00') !== 'A000000727') return {}
    const receiver = tlv(group.get('01') || '')
    const bin = receiver.get('00'),
      account = receiver.get('01')
    if (!/^\d{6}$/.test(bin) || !/^\d{4,30}$/.test(account)) return {}
    return { bin, account, description: tlv(data.get('62') || '').get('08') || '', name: '' }
  } catch {
    return {}
  }
}
export function transferRows(order) {
  const old = legacyVietQR(order.qr, order.amount)
  const t = order.transfer || {}
  const bin = t.bin || old.bin,
    account = t.account || old.account,
    description = t.description || old.description
  return [
    ['Ngân hàng', bin === '970422' ? 'Ngân hàng TMCP Quân đội (MB)' : bin, false],
    ['Chủ tài khoản', t.name, false],
    ['Số tài khoản', account, true],
    ['Số tiền', String(order.amount), true],
    ['Nội dung', description, true]
  ].filter(([, v]) => typeof v === 'string' && v.length > 0)
}
