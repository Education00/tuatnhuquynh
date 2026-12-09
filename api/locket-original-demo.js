const { randomUUID } = require('node:crypto')

module.exports = (req, res) => {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    res.writeHead(405).end()
    return
  }
  const months = Number(req.headers['x-demo-months'] ?? 1)
  if (![1,3,6,9,12].includes(months)) {
    res.writeHead(400).end()
    return
  }
  res.setHeader('Content-Type', 'application/json')
  res.setHeader('Cache-Control', 'no-store')
  res.end(JSON.stringify({ mode: 'demo', months, reference: randomUUID() }))
}
