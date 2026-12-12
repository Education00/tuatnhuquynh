export function checkoutSkeleton(label, kind = 'line') {
  const placeholder = document.createElement('div')
  placeholder.className = 'ha-load-block ha-load-' + kind
  placeholder.setAttribute('role', 'status')
  placeholder.setAttribute('aria-label', label)
  const shapes = {
    line: ['short'],
    lookup: ['avatar', 'title', 'wide', 'short'],
    qr: ['square', 'wide', 'short'],
    card: ['short', 'title', 'wide', 'square', 'wide', 'short']
  }
  for (const shape of shapes[kind]) {
    const bar = document.createElement('span')
    bar.className =
      shape === 'avatar' || shape === 'square' ? 'ha-load-' + shape : 'ha-load-line ha-load-' + shape
    bar.setAttribute('aria-hidden', 'true')
    placeholder.append(bar)
  }
  return placeholder
}
