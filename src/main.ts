import { open } from './server.ts'

const pages = (process.env.GAME_URL ?? '').split(',').map((page) => page.trim().replace(/\/+$/, '')).filter(Boolean)
const { port, close } = await open(Number(process.env.PORT ?? 8790), { pages })
console.log(`The rooms are open on port ${port}.`)

// Render sends this before it stops an old version.
for (const signal of ['SIGTERM', 'SIGINT'] as const) process.once(signal, () => void close().then(() => process.exit(0)))
