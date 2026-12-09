import { createApp } from '../server/app';
import { createCtx } from '../server/boot';
import { ensureDemoUsers } from '../server/seed';
import { createFakeSage } from '../server/sage';

export type App = ReturnType<typeof createApp>;

export function makeEnv() {
  const demo = createCtx({ dbPath: ':memory:', demo: true });
  ensureDemoUsers(demo);
  const live = createCtx({ dbPath: ':memory:', demo: false });
  const app = createApp({ live, demo, production: false });
  return { app, demo, live, sage: demo.sage as ReturnType<typeof createFakeSage> };
}

export interface Res<T = any> {
  status: number;
  json: T;
  headers: Record<string, unknown>;
  body: Buffer;
}

export class Client {
  cookie = '';
  constructor(
    public app: App,
    public label = '',
  ) {}

  private async send(method: string, url: string, payload?: unknown, extra: Record<string, string> = {}): Promise<Res> {
    const headers: Record<string, string> = { 'x-bp-csrf': '1', ...extra };
    if (this.cookie) headers.cookie = this.cookie;
    const res = await this.app.inject({ method: method as 'GET', url, payload: payload as string, headers });
    let json: any = null;
    try {
      json = res.body ? JSON.parse(res.body) : null;
    } catch {
      json = null;
    }
    return { status: res.statusCode, json, headers: res.headers as Record<string, unknown>, body: res.rawPayload };
  }

  get = (url: string) => this.send('GET', url);
  post = (url: string, body: unknown = {}) => this.send('POST', url, JSON.stringify(body), { 'content-type': 'application/json' });
  put = (url: string, body: unknown = {}) => this.send('PUT', url, JSON.stringify(body), { 'content-type': 'application/json' });
  patch = (url: string, body: unknown = {}) => this.send('PATCH', url, JSON.stringify(body), { 'content-type': 'application/json' });
  del = (url: string) => this.send('DELETE', url);

  async upload(url: string, bytes: Buffer, filename: string, type: string, fields: Record<string, string> = {}): Promise<Res> {
    const fd = new FormData();
    for (const [k, v] of Object.entries(fields)) fd.append(k, v);
    fd.append('file', new Blob([new Uint8Array(bytes)], { type }), filename);
    const packed = new Response(fd);
    const body = Buffer.from(await packed.arrayBuffer());
    const contentType = packed.headers.get('content-type')!;
    const headers: Record<string, string> = { 'x-bp-csrf': '1', 'content-type': contentType };
    if (this.cookie) headers.cookie = this.cookie;
    const res = await this.app.inject({ method: 'POST', url, payload: body, headers });
    let json: any = null;
    try {
      json = JSON.parse(res.body);
    } catch {
      json = null;
    }
    return { status: res.statusCode, json, headers: res.headers as Record<string, unknown>, body: res.rawPayload };
  }

  async persona(persona: string) {
    const res = await this.post('/api/demo/session', { persona });
    if (res.status !== 200) throw new Error(`persona ${persona}: ${res.status}`);
    this.cookie = String([res.headers['set-cookie']].flat()[0]).split(';')[0];
    return res.json.user;
  }
}

export async function as(app: App, persona: string) {
  const c = new Client(app, persona);
  await c.persona(persona);
  return c;
}

export const today = () => new Date().toISOString().slice(0, 10);
