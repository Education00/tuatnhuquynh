export function paymentState(order, link) {
  if (
    !link?.id ||
    link.orderCode !== order.order_code ||
    link.amount !== order.amount ||
    (order.payment_link_id && order.payment_link_id !== link.id)
  ) {
    throw new Error('payment_mismatch')
  }
  if (link.status === 'PAID' && link.amountPaid === order.amount && link.amountRemaining === 0) return 'paid'
  if (link.amountPaid !== 0 || link.status === 'PAID') return 'review'
  if (['CANCELLED', 'EXPIRED', 'FAILED'].includes(link.status)) return 'closed'
  return link.status === 'PENDING' ? 'pending' : 'review'
}

export function verifiedWebhook(order, data) {
  return (
    data.code === '00' &&
    data.currency === 'VND' &&
    data.orderCode === order.order_code &&
    data.amount === order.amount &&
    Boolean(order.payment_link_id) &&
    data.paymentLinkId === order.payment_link_id
  )
}

export function checkoutUrl(id) {
  return 'https://pay.payos.vn/web/' + encodeURIComponent(id)
}
