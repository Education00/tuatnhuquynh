const slides = document.querySelector('.dns-slides')
const controls = document.querySelector('.dns-controls')
const [previous, next] = controls.querySelectorAll('button')
const counter = controls.querySelector('span')
const total = slides.children.length
let current = -1

function updateControls() {
  const index = Math.max(0, Math.min(total - 1, Math.round(slides.scrollLeft / slides.clientWidth)))
  if (index === current) return
  current = index
  previous.disabled = current === 0
  next.disabled = current === total - 1
  counter.textContent = `Ảnh ${current + 1} / ${total}`
}

previous.addEventListener('click', () => slides.scrollBy({ left: -slides.clientWidth }))
next.addEventListener('click', () => slides.scrollBy({ left: slides.clientWidth }))
slides.addEventListener('scroll', updateControls)
updateControls()
controls.hidden = false
