const heroSnow = document.querySelector('.holiday-snow')
if (heroSnow && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
  const flakes = document.createDocumentFragment()
  for (let i = 0; i < 54; i++) {
    const flake = document.createElement('i')
    flake.style.setProperty('--left', 2 + ((37 * i) % 97) + '%')
    flake.style.setProperty('--size', 5 + (i % 3) + 'px')
    flake.style.setProperty('--duration', 21 + 2 * (i % 5) + 's')
    flake.style.setProperty('--delay', -2.7 * i + 's')
    flake.style.setProperty('--drift', (i % 2 ? 26 : -22) + 'px')
    flakes.append(flake)
  }
  heroSnow.append(flakes)
  new ResizeObserver(() => heroSnow.style.setProperty('--fall', heroSnow.offsetHeight + 20 + 'px')).observe(
    heroSnow
  )
  new IntersectionObserver(([entry]) => heroSnow.classList.toggle('in-view', entry.isIntersecting)).observe(
    heroSnow
  )
}

const homeHeader = document.querySelector('.site-index header')
if (homeHeader) {
  const setHeaderBackground = () => homeHeader.classList.toggle('over-content', window.scrollY > 48)
  window.addEventListener('scroll', setHeaderBackground, { passive: true })
  setHeaderBackground()
}
