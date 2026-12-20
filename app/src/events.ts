import type { WebSocket } from 'ws';
import type { DashboardEvent } from './types.js';

export class DashboardEventBus {
  private readonly clients = new Set<WebSocket>();

  addClient(socket: WebSocket): void {
    this.clients.add(socket);
    socket.on('close', () => {
      this.clients.delete(socket);
    });
    socket.on('error', () => {
      this.clients.delete(socket);
    });
  }

  get clientCount(): number {
    return this.clients.size;
  }

  emit(type: DashboardEvent['type'], data: Record<string, unknown>): void {
    const payload = JSON.stringify({
      type,
      timestamp: new Date().toISOString(),
      data,
    } satisfies DashboardEvent);

    for (const client of this.clients) {
      if (client.readyState === 1 /* OPEN */) {
        try {
          client.send(payload);
        } catch {
          this.clients.delete(client);
        }
      }
    }
  }
}

export const eventBus = new DashboardEventBus();
