const paymentPlans = new Map([
  ['trial', ['Locket Mod dùng thử', 'Miễn phí', 'Thời hạn 3 ngày']],
  ['year', ['Locket Mod 1 Năm', '5.000đ', 'Thời hạn 365 ngày']],
  ['lifetime', ['Locket Mod Vĩnh Viễn', '10.000đ', 'Dùng trọn đời']]
])
const chosenPlan = new URLSearchParams(location.search).get('plan')
const backToPlans = document.querySelector('#back-to-plans')
if (location.hostname.endsWith('.chatgpt.site') || location.hostname === 'localhost') backToPlans.href = '/#pricing'
if (paymentPlans.has(chosenPlan)) {
  const [title, price, duration] = paymentPlans.get(chosenPlan)
  document.querySelector('#order-name').textContent = title
  document.querySelector('#order-duration').textContent = duration
  document.querySelector('#order-price').textContent = price
  document.querySelector('#order-summary').hidden = false
  const handle = new URLSearchParams(location.hash.slice(1)).get('handle') || ''
  if (/^[a-z0-9_.-]{1,64}$/i.test(handle)) lastLookupHandle = handle
  openCheckout(chosenPlan, ...paymentPlans.get(chosenPlan), backToPlans)
} else {
  const list = document.createElement('ul')
  for (const [id, [title, price]] of paymentPlans) {
    const item = document.createElement('li')
    const link = document.createElement('a')
    link.href = '?plan='+id
    link.textContent = title+' · '+price
    item.append(link)
    list.append(item)
  }
  document.querySelector('#checkout-content').append(list)
}
