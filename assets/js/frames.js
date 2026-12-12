const one = (selector) => document.querySelector(selector)
const all = (selector) => [...document.querySelectorAll(selector)]
const dialog = one('#info')
function showInfo(title, description) {
  dialog.querySelector('h2').textContent = title
  dialog.querySelector('p').textContent = description
  dialog.showModal()
}
dialog.addEventListener('click', (event) => {
  if (event.target === dialog) dialog.close()
})
const cards = all('button.cs-card')
if (cards.length) {
  const tabs = all('.cs-tab')
  const overlay = one('.cs-preview .overlay')
  const name = one('.cs-preview-name')
  const status = one('.cs-status')
  const upload = one('.cs-upload input')
  let chosen = null
  let uploaded = null
  let selection = 0
  function selectFrame(card, image, label) {
    chosen = card
    cards.forEach((item) => {
      item.classList.toggle('sel', item === card)
      item.setAttribute('aria-pressed', String(item === card))
    })
    for (const img of [overlay, one('.cs-dock .overlay')]) img.src = image
    name.textContent = one('.cs-dock .cs-card-name').textContent = label
    status.textContent = one('.cs-dock-sub').textContent = 'Xem trước'
  }
  cards.forEach((card) =>
    card.addEventListener('click', () => {
      selection++
      selectFrame(card, card.querySelector('.overlay').src, card.querySelector('.cs-card-name').textContent)
    })
  )
  tabs.forEach((tab, index) => {
    const group = tab.firstChild.textContent.trim()
    const matches = (card) => !index || card.dataset.cat === group
    tab.querySelector('span').textContent = cards.filter(matches).length
    tab.addEventListener('click', () => {
      tabs.forEach((item) => {
        item.classList.toggle('on', item === tab)
        item.setAttribute('aria-selected', String(item === tab))
      })
      cards.forEach((card) => {
        card.hidden = !matches(card)
      })
      one('.cs-count').textContent = cards.filter((card) => !card.hidden).length + ' khung'
      upload.parentElement.hidden = index !== 0
    })
  })
  upload.disabled = false
  upload.addEventListener('change', async () => {
    const file = upload.files[0]
    if (!file) return
    if (file.type !== 'image/png' || file.size > 5 * 1024 * 1024) {
      showInfo('Chưa thể mở ảnh', 'Vui lòng chọn ảnh PNG có dung lượng tối đa 5 MB.')
      upload.value = ''
      return
    }
    const pending = ++selection
    const url = URL.createObjectURL(file)
    const candidate = new Image()
    candidate.src = url
    try {
      await candidate.decode()
      if (candidate.naturalWidth !== candidate.naturalHeight) throw new Error('not_square')
    } catch {
      URL.revokeObjectURL(url)
      if (pending === selection)
        showInfo('Không thể dùng ảnh này', 'Hãy chọn ảnh PNG có chiều rộng và chiều cao bằng nhau.')
      return
    } finally {
      upload.value = ''
    }
    if (pending !== selection) {
      URL.revokeObjectURL(url)
      return
    }
    if (uploaded) URL.revokeObjectURL(uploaded)
    uploaded = url
    selectFrame(null, uploaded, file.name)
  })
  const dockButton = one('.cs-dock button')
  dockButton.textContent = 'Tải khung'
  for (const button of [dockButton, one('.cs-preview button')]) {
    button.addEventListener('click', async () => {
      if (button.disabled) return
      const frame = chosen?.querySelector('.overlay').getAttribute('src')
      const filename = name.textContent
        .normalize('NFD')
        .toLowerCase()
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/đ/g, 'd')
        .replace(/[^a-z0-9]+/g, '-')
      const link = document.createElement('a')
      link.download = frame ? 'khung-' + filename + '.webp' : 'khung-ca-nhan.png'
      button.disabled = true
      try {
        if (frame) {
          const response = await fetch(frame)
          if (!response.ok || !response.headers.get('content-type')?.startsWith('image/'))
            throw new Error('frame_unavailable')
          const url = URL.createObjectURL(await response.blob())
          link.href = url
          setTimeout(() => URL.revokeObjectURL(url), 60000)
        } else link.href = uploaded
        link.click()
        if (frame) {
          try {
            localStorage.setItem('uplocket-preview-frame', frame)
          } catch {}
        }
      } catch {
        showInfo('Chưa tải được khung', 'Kiểm tra kết nối và thử lại.')
      } finally {
        button.disabled = false
      }
    })
  }
  let saved
  try {
    saved = localStorage.getItem('uplocket-preview-frame')
  } catch {}
  const initial =
    cards.find((card) => card.querySelector('.overlay').getAttribute('src') === saved) || cards[0]
  initial.click()
}
