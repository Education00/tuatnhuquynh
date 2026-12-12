const vnd = new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' })
const dates = new Intl.DateTimeFormat('vi-VN', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'Asia/Ho_Chi_Minh'
})

export function money(value) {
  return value !== '' && value != null && Number.isSafeInteger(Number(value))
    ? vnd.format(Number(value))
    : '—'
}

export function date(value) {
  const time = new Date(value)
  return value && Number.isFinite(time.getTime()) ? dates.format(time) : '—'
}
