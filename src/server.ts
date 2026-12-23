import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { WebSocketServer, type WebSocket } from 'ws'
import { refuse, Rooms, VERSION } from './room.ts'

const DOOR = /^\/room\/([a-z0-9-]{3,24})$/
const LOCAL = /^https?:\/\/localhost(:\d+)?$/
/** These mean that a page was closed or left. Everything else is a broken line. */
const GOODBYE = new Set([1000, 1001, 1005])

interface Options {
  /** Pages that may connect, such as https://my-game.vercel.app. An empty list lets in every page. */
  pages?: readonly string[]
  /** Milliseconds between two looks at who is still there. */
  beat?: number
}

export async function open(port: number, { pages = [], beat = 15_000 }: Options = {}): Promise<{ port: number; close(): Promise<void> }> {
  const rooms = new Rooms()
  const alive = new WeakSet<WebSocket>()
  // Render asks here whether the server is well, and the game asks here to wake it up.
  const server = createServer((_request, response) => {
    response.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'access-control-allow-origin': '*' })
    response.end('The rooms are open.\n')
  })
  const door = new WebSocketServer({ noServer: true, maxPayload: 4096 })
  const mayEnter = (page = '') => pages.length === 0 || pages.includes(page) || LOCAL.test(page)

  server.on('upgrade', (request, socket, head) => {
    socket.on('error', () => socket.destroy())
    const address = URL.parse(request.url ?? '/', 'http://rooms')
    const code = address?.pathname.match(DOOR)?.[1]
    if (!address || !code || !mayEnter(request.headers.origin)) return void socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n')
    door.handleUpgrade(request, socket, head, (line) => {
      // A line that breaks reports an error first. What has to be done happens in 'close', which always follows.
      line.on('error', () => {})
      const ask = address.searchParams
      if (Number(ask.get('v')) !== VERSION) return void refuse(line, 4004, 'old')
      const seat = rooms.enter(code, line, ask.get('name') ?? '', ask.get('key') || randomUUID(), Date.now())
      if (!seat) return
      alive.add(line)
      line.on('pong', () => alive.add(line))
      line.on('message', (data, binary) => {
        alive.add(line)
        if (!binary) seat.hear(data.toString(), Date.now())
      })
      line.on('close', (why) => seat.leave(GOODBYE.has(why), Date.now()))
    })
  })

  // When Wi-Fi goes away nobody tells the server. So it asks, and hangs up when there is no answer until the next time.
  const heart = setInterval(() => {
    for (const line of door.clients) {
      if (!alive.delete(line)) line.terminate()
      else line.ping()
    }
    rooms.sweep(Date.now())
  }, beat)

  await new Promise<void>((done, fail) => {
    server.once('error', fail)
    server.listen(port, done)
  })
  return {
    port: (server.address() as AddressInfo).port,
    close: () =>
      new Promise((done) => {
        clearInterval(heart)
        // 1012 is "starts again". The games connect again by themselves.
        for (const line of door.clients) line.close(1012, 'restart')
        setTimeout(() => door.clients.forEach((line) => line.terminate()), 1000).unref()
        server.close(() => done())
      }),
  }
}
