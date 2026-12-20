import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { config, type SupportedLang } from './config.js';
import type {
  CallEventRecord,
  CallRecord,
  CallSource,
  CallStatus,
  CallerProfile,
  Incident,
  IncidentStatus,
  RankedTechnician,
  Severity,
  Technician,
  Trade,
} from './types.js';

// Service area centroid (Austin Metro demo dispatch grid for geospatial Haversine routing)
export const SERVICE_ZONES: Array<{ name: string; keywords: string[]; lat: number; lng: number }> = [
  { name: 'Downtown', keywords: ['downtown', 'congress', '6th', 'center', 'city center', 'main'], lat: 30.2672, lng: -97.7431 },
  { name: 'Eastside', keywords: ['east', 'cesar chavez', 'eastside', 'mueller'], lat: 30.2649, lng: -97.7165 },
  { name: 'South Congress', keywords: ['south', 'soco', 'barton', 'zilker', 'riverside', 'oak'], lat: 30.2442, lng: -97.7521 },
  { name: 'North Loop', keywords: ['north', 'hyde park', 'loop', 'burnet', 'lamar', 'campus'], lat: 30.3176, lng: -97.7289 },
  { name: 'Domain', keywords: ['domain', 'tech ridge', 'arboretum', 'nw', 'northwest'], lat: 30.4021, lng: -97.7253 },
  { name: 'Westlake', keywords: ['west', 'westlake', 'bee cave', 'tarrytown', 'lake'], lat: 30.2913, lng: -97.7924 },
];

const SEED_TECHNICIANS: Array<Omit<Technician, 'status' | 'activeIncidentCode'>> = [
  {
    id: 'TECH-101',
    name: 'Elena Morales',
    trade: 'plumbing',
    secondaryTrades: ['gas_safety'],
    certifications: ['Master Plumber', 'Emergency Shutoff'],
    zone: 'Downtown',
    lat: 30.2715,
    lng: -97.7458,
    phoneExt: '2101',
    rating: 4.9,
  },
  {
    id: 'TECH-102',
    name: 'Marcus Chen',
    trade: 'electrical',
    secondaryTrades: ['hvac'],
    certifications: ['Licensed Electrician', 'High-Voltage Safe'],
    zone: 'Eastside',
    lat: 30.2692,
    lng: -97.7138,
    phoneExt: '2102',
    rating: 4.8,
  },
  {
    id: 'TECH-103',
    name: 'Priya Nair',
    trade: 'gas_safety',
    secondaryTrades: ['plumbing', 'hvac'],
    certifications: ['Gas Leak Specialist', 'HAZMAT Level 1'],
    zone: 'North Loop',
    lat: 30.3121,
    lng: -97.7344,
    phoneExt: '2103',
    rating: 5.0,
  },
  {
    id: 'TECH-104',
    name: 'Devon Brooks',
    trade: 'roadside',
    secondaryTrades: ['locksmith'],
    certifications: ['EV Roadside Certified', 'Heavy Tow Dispatch'],
    zone: 'South Congress',
    lat: 30.2412,
    lng: -97.7484,
    phoneExt: '2104',
    rating: 4.9,
  },
  {
    id: 'TECH-105',
    name: 'Hanna Lind',
    trade: 'hvac',
    secondaryTrades: ['electrical'],
    certifications: ['EPA 608 Universal', 'Heatwave Priority'],
    zone: 'Domain',
    lat: 30.3982,
    lng: -97.7219,
    phoneExt: '2105',
    rating: 4.7,
  },
  {
    id: 'TECH-106',
    name: 'Carlos Vega',
    trade: 'locksmith',
    secondaryTrades: ['roadside'],
    certifications: ['Residential Lockout', 'Smart Lock Rekey'],
    zone: 'Westlake',
    lat: 30.2894,
    lng: -97.7882,
    phoneExt: '2106',
    rating: 4.8,
  },
  {
    id: 'TECH-107',
    name: 'Tariq Hassan',
    trade: 'plumbing',
    secondaryTrades: ['hvac'],
    certifications: ['Hydro-Jetting', 'Flood Containment'],
    zone: 'South Congress',
    lat: 30.2335,
    lng: -97.7641,
    phoneExt: '2107',
    rating: 4.8,
  },
  {
    id: 'TECH-108',
    name: 'Sarah Jenkins',
    trade: 'electrical',
    secondaryTrades: ['gas_safety'],
    certifications: ['Panel Replacement', 'Generator Backup'],
    zone: 'North Loop',
    lat: 30.3282,
    lng: -97.7205,
    phoneExt: '2108',
    rating: 4.9,
  },
];

export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function resolveLocationCoordinates(address: string): { lat: number; lng: number; zone: string } {
  const lower = address.toLowerCase();
  for (const zone of SERVICE_ZONES) {
    if (zone.keywords.some((kw) => lower.includes(kw))) {
      // Deterministic tiny jitter based on address text so multiple incidents don't overlap identically
      const hash = crypto.createHash('sha256').update(lower).digest();
      const jLat = ((hash[0] ?? 128) - 128) * 0.00012;
      const jLng = ((hash[1] ?? 128) - 128) * 0.00012;
      return { lat: zone.lat + jLat, lng: zone.lng + jLng, zone: zone.name };
    }
  }
  const hash = crypto.createHash('sha256').update(lower || 'default').digest();
  const base = SERVICE_ZONES[0]!;
  return {
    lat: base.lat + ((hash[0] ?? 128) - 128) * 0.00035,
    lng: base.lng + ((hash[1] ?? 128) - 128) * 0.00035,
    zone: base.name,
  };
}

class DispatchDatabase {
  private readonly db: DatabaseSync;

  constructor(dbPath: string) {
    const resolved = path.resolve(process.cwd(), dbPath);
    fs.mkdirSync(path.dirname(resolved), { recursive: true });
    this.db = new DatabaseSync(resolved);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.migrate();
    this.seedTechnicians();
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS technicians (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        trade TEXT NOT NULL,
        secondary_trades TEXT NOT NULL,
        certifications TEXT NOT NULL,
        zone TEXT NOT NULL,
        lat REAL NOT NULL,
        lng REAL NOT NULL,
        status TEXT NOT NULL DEFAULT 'available',
        phone_ext TEXT NOT NULL,
        rating REAL NOT NULL,
        active_incident_code TEXT
      );

      CREATE TABLE IF NOT EXISTS caller_profiles (
        phone TEXT PRIMARY KEY,
        name TEXT,
        default_address TEXT,
        default_lat REAL,
        default_lng REAL,
        preferred_lang TEXT NOT NULL DEFAULT 'en-US',
        total_calls INTEGER NOT NULL DEFAULT 0,
        last_call_at TEXT
      );

      CREATE TABLE IF NOT EXISTS calls (
        call_sid TEXT PRIMARY KEY,
        session_id TEXT,
        from_number TEXT NOT NULL,
        to_number TEXT NOT NULL,
        direction TEXT NOT NULL,
        source TEXT NOT NULL,
        status TEXT NOT NULL,
        language TEXT NOT NULL DEFAULT 'en-US',
        severity TEXT,
        turns INTEGER NOT NULL DEFAULT 0,
        interrupts INTEGER NOT NULL DEFAULT 0,
        language_switches INTEGER NOT NULL DEFAULT 0,
        avg_ttft_ms REAL,
        avg_ttfa_ms REAL,
        handoff_reason TEXT,
        incident_code TEXT,
        started_at TEXT NOT NULL,
        ended_at TEXT
      );

      CREATE TABLE IF NOT EXISTS call_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        call_sid TEXT NOT NULL,
        kind TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (call_sid) REFERENCES calls(call_sid) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_call_events_sid ON call_events(call_sid);

      CREATE TABLE IF NOT EXISTS incidents (
        code TEXT PRIMARY KEY,
        call_sid TEXT NOT NULL,
        caller_phone TEXT NOT NULL,
        caller_name TEXT,
        trade TEXT NOT NULL,
        severity TEXT NOT NULL,
        summary TEXT NOT NULL,
        address TEXT NOT NULL,
        lat REAL NOT NULL,
        lng REAL NOT NULL,
        technician_id TEXT,
        technician_name TEXT,
        eta_minutes INTEGER,
        status TEXT NOT NULL,
        safety_instructions TEXT,
        sms_sent INTEGER NOT NULL DEFAULT 0,
        source TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_incidents_caller ON incidents(caller_phone);
    `);
  }

  private seedTechnicians(): void {
    const stmt = this.db.prepare(`
      INSERT OR IGNORE INTO technicians
        (id, name, trade, secondary_trades, certifications, zone, lat, lng, status, phone_ext, rating, active_incident_code)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'available', ?, ?, NULL)
    `);
    for (const t of SEED_TECHNICIANS) {
      stmt.run(
        t.id,
        t.name,
        t.trade,
        JSON.stringify(t.secondaryTrades),
        JSON.stringify(t.certifications),
        t.zone,
        t.lat,
        t.lng,
        t.phoneExt,
        t.rating,
      );
    }
  }

  private mapTech(row: Record<string, unknown>): Technician {
    return {
      id: String(row.id),
      name: String(row.name),
      trade: String(row.trade) as Trade,
      secondaryTrades: JSON.parse(String(row.secondary_trades)) as Trade[],
      certifications: JSON.parse(String(row.certifications)) as string[],
      zone: String(row.zone),
      lat: Number(row.lat),
      lng: Number(row.lng),
      status: String(row.status) as Technician['status'],
      phoneExt: String(row.phone_ext),
      rating: Number(row.rating),
      activeIncidentCode: row.active_incident_code ? String(row.active_incident_code) : null,
    };
  }

  private mapCall(row: Record<string, unknown>): CallRecord {
    return {
      callSid: String(row.call_sid),
      sessionId: row.session_id ? String(row.session_id) : null,
      fromNumber: String(row.from_number),
      toNumber: String(row.to_number),
      direction: String(row.direction),
      source: String(row.source) as CallSource,
      status: String(row.status) as CallStatus,
      language: String(row.language) as SupportedLang,
      severity: row.severity ? (String(row.severity) as Severity) : null,
      turns: Number(row.turns),
      interrupts: Number(row.interrupts),
      languageSwitches: Number(row.language_switches),
      avgTtftMs: row.avg_ttft_ms === null ? null : Number(row.avg_ttft_ms),
      avgTtfaMs: row.avg_ttfa_ms === null ? null : Number(row.avg_ttfa_ms),
      handoffReason: row.handoff_reason ? String(row.handoff_reason) : null,
      incidentCode: row.incident_code ? String(row.incident_code) : null,
      startedAt: String(row.started_at),
      endedAt: row.ended_at ? String(row.ended_at) : null,
    };
  }

  private mapIncident(row: Record<string, unknown>): Incident {
    return {
      code: String(row.code),
      callSid: String(row.call_sid),
      callerPhone: String(row.caller_phone),
      callerName: row.caller_name ? String(row.caller_name) : null,
      trade: String(row.trade) as Trade,
      severity: String(row.severity) as Severity,
      summary: String(row.summary),
      address: String(row.address),
      lat: Number(row.lat),
      lng: Number(row.lng),
      technicianId: row.technician_id ? String(row.technician_id) : null,
      technicianName: row.technician_name ? String(row.technician_name) : null,
      etaMinutes: row.eta_minutes === null ? null : Number(row.eta_minutes),
      status: String(row.status) as IncidentStatus,
      safetyInstructions: row.safety_instructions ? String(row.safety_instructions) : null,
      smsSent: Number(row.sms_sent) === 1,
      source: String(row.source) as CallSource,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  listTechnicians(): Technician[] {
    const rows = this.db.prepare('SELECT * FROM technicians ORDER BY id ASC').all() as Array<
      Record<string, unknown>
    >;
    return rows.map((r) => this.mapTech(r));
  }

  findNearestTechnicians(trade: Trade, address: string, includeBusy = false): RankedTechnician[] {
    const target = resolveLocationCoordinates(address);
    const techs = this.listTechnicians();
    return techs
      .filter((t) => (includeBusy ? true : t.status === 'available'))
      .filter((t) => t.trade === trade || t.secondaryTrades.includes(trade))
      .map((t) => {
        const distanceKm = Number(haversineKm(target.lat, target.lng, t.lat, t.lng).toFixed(1));
        const primaryBonus = t.trade === trade ? 0 : 4;
        const etaMinutes = Math.max(8, Math.round(distanceKm * 2.4 + 6 + primaryBonus));
        return { ...t, distanceKm, etaMinutes };
      })
      .sort((a, b) => a.etaMinutes - b.etaMinutes || b.rating - a.rating);
  }

  getCallerProfile(phone: string): CallerProfile | null {
    const row = this.db
      .prepare('SELECT * FROM caller_profiles WHERE phone = ?')
      .get(phone) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      phone: String(row.phone),
      name: row.name ? String(row.name) : null,
      defaultAddress: row.default_address ? String(row.default_address) : null,
      defaultLat: row.default_lat === null ? null : Number(row.default_lat),
      defaultLng: row.default_lng === null ? null : Number(row.default_lng),
      preferredLang: String(row.preferred_lang) as SupportedLang,
      totalCalls: Number(row.total_calls),
      lastCallAt: row.last_call_at ? String(row.last_call_at) : null,
    };
  }

  upsertCallerProfile(input: {
    phone: string;
    name?: string | null;
    defaultAddress?: string | null;
    preferredLang?: SupportedLang;
    incrementCalls?: boolean;
  }): CallerProfile {
    const existing = this.getCallerProfile(input.phone);
    const now = new Date().toISOString();
    const coords = input.defaultAddress ? resolveLocationCoordinates(input.defaultAddress) : null;
    const nextName = input.name ?? existing?.name ?? null;
    const nextAddr = input.defaultAddress ?? existing?.defaultAddress ?? null;
    const nextLat = coords?.lat ?? existing?.defaultLat ?? null;
    const nextLng = coords?.lng ?? existing?.defaultLng ?? null;
    const nextLang = input.preferredLang ?? existing?.preferredLang ?? 'en-US';
    const nextCalls = (existing?.totalCalls ?? 0) + (input.incrementCalls ? 1 : 0);

    this.db
      .prepare(`
        INSERT INTO caller_profiles (phone, name, default_address, default_lat, default_lng, preferred_lang, total_calls, last_call_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(phone) DO UPDATE SET
          name = excluded.name,
          default_address = excluded.default_address,
          default_lat = excluded.default_lat,
          default_lng = excluded.default_lng,
          preferred_lang = excluded.preferred_lang,
          total_calls = excluded.total_calls,
          last_call_at = excluded.last_call_at
      `)
      .run(input.phone, nextName, nextAddr, nextLat, nextLng, nextLang, nextCalls, now);

    return this.getCallerProfile(input.phone)!;
  }

  createOrUpdateCall(record: CallRecord): CallRecord {
    this.db
      .prepare(`
        INSERT INTO calls (
          call_sid, session_id, from_number, to_number, direction, source, status, language,
          severity, turns, interrupts, language_switches, avg_ttft_ms, avg_ttfa_ms,
          handoff_reason, incident_code, started_at, ended_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(call_sid) DO UPDATE SET
          session_id = excluded.session_id,
          status = excluded.status,
          language = excluded.language,
          severity = excluded.severity,
          turns = excluded.turns,
          interrupts = excluded.interrupts,
          language_switches = excluded.language_switches,
          avg_ttft_ms = excluded.avg_ttft_ms,
          avg_ttfa_ms = excluded.avg_ttfa_ms,
          handoff_reason = excluded.handoff_reason,
          incident_code = excluded.incident_code,
          ended_at = excluded.ended_at
      `)
      .run(
        record.callSid,
        record.sessionId,
        record.fromNumber,
        record.toNumber,
        record.direction,
        record.source,
        record.status,
        record.language,
        record.severity,
        record.turns,
        record.interrupts,
        record.languageSwitches,
        record.avgTtftMs,
        record.avgTtfaMs,
        record.handoffReason,
        record.incidentCode,
        record.startedAt,
        record.endedAt,
      );
    return record;
  }

  appendCallEvent(event: CallEventRecord): CallEventRecord {
    const res = this.db
      .prepare(`
        INSERT INTO call_events (call_sid, kind, payload_json, created_at)
        VALUES (?, ?, ?, ?)
      `)
      .run(event.callSid, event.kind, JSON.stringify(event.payload), event.createdAt);
    return { ...event, id: Number(res.lastInsertRowid) };
  }

  getCall(callSid: string): CallRecord | null {
    const row = this.db.prepare('SELECT * FROM calls WHERE call_sid = ?').get(callSid) as
      | Record<string, unknown>
      | undefined;
    return row ? this.mapCall(row) : null;
  }

  listCalls(limit = 30): CallRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM calls ORDER BY started_at DESC LIMIT ?')
      .all(limit) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapCall(r));
  }

  getCallEvents(callSid: string): CallEventRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM call_events WHERE call_sid = ? ORDER BY id ASC')
      .all(callSid) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: Number(r.id),
      callSid: String(r.call_sid),
      kind: String(r.kind) as CallEventRecord['kind'],
      payload: JSON.parse(String(r.payload_json)) as Record<string, unknown>,
      createdAt: String(r.created_at),
    }));
  }

  listIncidents(limit = 50): Incident[] {
    const rows = this.db
      .prepare('SELECT * FROM incidents ORDER BY updated_at DESC LIMIT ?')
      .all(limit) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapIncident(r));
  }

  getIncidentsByCaller(phone: string, limit = 5): Incident[] {
    const rows = this.db
      .prepare('SELECT * FROM incidents WHERE caller_phone = ? ORDER BY created_at DESC LIMIT ?')
      .all(phone, limit) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapIncident(r));
  }

  getIncident(code: string): Incident | null {
    const row = this.db
      .prepare('SELECT * FROM incidents WHERE code = ?')
      .get(code.toUpperCase()) as Record<string, unknown> | undefined;
    return row ? this.mapIncident(row) : null;
  }

  private generateIncidentCode(): string {
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const bytes = crypto.randomBytes(4);
    let suffix = '';
    for (let i = 0; i < 4; i++) {
      suffix += alphabet[(bytes[i] ?? 0) % alphabet.length];
    }
    return `LD-${suffix}`;
  }

  reserveDispatchAtomic(input: {
    callSid: string;
    callerPhone: string;
    callerName?: string | null;
    trade: Trade;
    severity: Severity;
    summary: string;
    address: string;
    preferredTechId?: string;
    safetyInstructions?: string | null;
    source: CallSource;
  }): { incident: Incident; technician: RankedTechnician | null } {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const coords = resolveLocationCoordinates(input.address);
      const candidates = this.findNearestTechnicians(input.trade, input.address, false);
      const chosen =
        (input.preferredTechId ? candidates.find((c) => c.id === input.preferredTechId) : undefined) ??
        candidates[0] ??
        null;

      const code = this.generateIncidentCode();
      const now = new Date().toISOString();

      if (chosen) {
        const upd = this.db
          .prepare(
            "UPDATE technicians SET status = 'dispatched', active_incident_code = ? WHERE id = ? AND status = 'available'",
          )
          .run(code, chosen.id);
        if (upd.changes !== 1) {
          throw new Error(`Technician ${chosen.id} became unavailable during reservation`);
        }
      }

      const status: IncidentStatus = chosen ? 'confirmed' : 'escalated';

      this.db
        .prepare(`
          INSERT INTO incidents (
            code, call_sid, caller_phone, caller_name, trade, severity, summary,
            address, lat, lng, technician_id, technician_name, eta_minutes,
            status, safety_instructions, sms_sent, source, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)
        `)
        .run(
          code,
          input.callSid,
          input.callerPhone,
          input.callerName ?? null,
          input.trade,
          input.severity,
          input.summary,
          input.address,
          coords.lat,
          coords.lng,
          chosen?.id ?? null,
          chosen?.name ?? null,
          chosen?.etaMinutes ?? null,
          status,
          input.safetyInstructions ?? null,
          input.source,
          now,
          now,
        );

      this.db.exec('COMMIT');

      this.upsertCallerProfile({
        phone: input.callerPhone,
        name: input.callerName ?? undefined,
        defaultAddress: input.address,
      });

      return { incident: this.getIncident(code)!, technician: chosen };
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  updateOrCancelIncidentAtomic(input: {
    code: string;
    action: 'update' | 'cancel';
    newTrade?: Trade;
    newSeverity?: Severity;
    newSummary?: string;
    newAddress?: string;
  }): { incident: Incident; reassignedTech: RankedTechnician | null } | null {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const existing = this.getIncident(input.code);
      if (!existing) {
        this.db.exec('ROLLBACK');
        return null;
      }
      const now = new Date().toISOString();

      if (input.action === 'cancel') {
        if (existing.technicianId) {
          this.db
            .prepare(
              "UPDATE technicians SET status = 'available', active_incident_code = NULL WHERE id = ? AND active_incident_code = ?",
            )
            .run(existing.technicianId, existing.code);
        }
        this.db
          .prepare("UPDATE incidents SET status = 'cancelled', updated_at = ? WHERE code = ?")
          .run(now, existing.code);
        this.db.exec('COMMIT');
        return { incident: this.getIncident(existing.code)!, reassignedTech: null };
      }

      const nextTrade = input.newTrade ?? existing.trade;
      const nextSeverity = input.newSeverity ?? existing.severity;
      const nextSummary = input.newSummary ?? existing.summary;
      const nextAddress = input.newAddress ?? existing.address;
      const coords = resolveLocationCoordinates(nextAddress);

      let techId = existing.technicianId;
      let techName = existing.technicianName;
      let etaMinutes = existing.etaMinutes;
      let reassignedTech: RankedTechnician | null = null;

      if (input.newTrade && input.newTrade !== existing.trade) {
        // Release previous technician when switching trade mid-call
        if (existing.technicianId) {
          this.db
            .prepare(
              "UPDATE technicians SET status = 'available', active_incident_code = NULL WHERE id = ? AND active_incident_code = ?",
            )
            .run(existing.technicianId, existing.code);
        }
        const replacement = this.findNearestTechnicians(nextTrade, nextAddress, false)[0] ?? null;
        if (replacement) {
          this.db
            .prepare(
              "UPDATE technicians SET status = 'dispatched', active_incident_code = ? WHERE id = ?",
            )
            .run(existing.code, replacement.id);
          techId = replacement.id;
          techName = replacement.name;
          etaMinutes = replacement.etaMinutes;
          reassignedTech = replacement;
        } else {
          techId = null;
          techName = null;
          etaMinutes = null;
        }
      }

      this.db
        .prepare(`
          UPDATE incidents
          SET trade = ?, severity = ?, summary = ?, address = ?, lat = ?, lng = ?,
              technician_id = ?, technician_name = ?, eta_minutes = ?,
              status = ?, updated_at = ?
          WHERE code = ?
        `)
        .run(
          nextTrade,
          nextSeverity,
          nextSummary,
          nextAddress,
          coords.lat,
          coords.lng,
          techId,
          techName,
          etaMinutes,
          techId ? 'updated' : 'escalated',
          now,
          existing.code,
        );

      this.db.exec('COMMIT');
      return { incident: this.getIncident(existing.code)!, reassignedTech };
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  setIncidentStatus(code: string, status: IncidentStatus): Incident | null {
    const existing = this.getIncident(code);
    if (!existing) return null;
    const now = new Date().toISOString();
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db
        .prepare('UPDATE incidents SET status = ?, updated_at = ? WHERE code = ?')
        .run(status, now, existing.code);
      if ((status === 'resolved' || status === 'cancelled') && existing.technicianId) {
        this.db
          .prepare(
            "UPDATE technicians SET status = 'available', active_incident_code = NULL WHERE id = ? AND active_incident_code = ?",
          )
          .run(existing.technicianId, existing.code);
      }
      this.db.exec('COMMIT');
      return this.getIncident(existing.code);
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  markIncidentSmsSent(code: string): void {
    this.db.prepare('UPDATE incidents SET sms_sent = 1 WHERE code = ?').run(code);
  }

  resetDemoFleet(): void {
    this.db.exec("UPDATE technicians SET status = 'available', active_incident_code = NULL");
  }

  getOverviewMetrics(): {
    totalCalls: number;
    liveCalls: number;
    totalIncidents: number;
    openIncidents: number;
    availableTechs: number;
    totalTechs: number;
    totalInterruptsRecovered: number;
    avgTtfaMs: number | null;
    avgTtftMs: number | null;
  } {
    const callStats = this.db
      .prepare(`
        SELECT
          COUNT(*) AS total_calls,
          SUM(CASE WHEN source = 'live_twilio' THEN 1 ELSE 0 END) AS live_calls,
          COALESCE(SUM(interrupts), 0) AS interrupts,
          AVG(avg_ttfa_ms) AS avg_ttfa,
          AVG(avg_ttft_ms) AS avg_ttft
        FROM calls
      `)
      .get() as Record<string, unknown>;

    const incStats = this.db
      .prepare(`
        SELECT
          COUNT(*) AS total_incidents,
          SUM(CASE WHEN status NOT IN ('cancelled', 'resolved') THEN 1 ELSE 0 END) AS open_incidents
        FROM incidents
      `)
      .get() as Record<string, unknown>;

    const techStats = this.db
      .prepare(`
        SELECT
          COUNT(*) AS total_techs,
          SUM(CASE WHEN status = 'available' THEN 1 ELSE 0 END) AS available_techs
        FROM technicians
      `)
      .get() as Record<string, unknown>;

    return {
      totalCalls: Number(callStats.total_calls ?? 0),
      liveCalls: Number(callStats.live_calls ?? 0),
      totalIncidents: Number(incStats.total_incidents ?? 0),
      openIncidents: Number(incStats.open_incidents ?? 0),
      availableTechs: Number(techStats.available_techs ?? 0),
      totalTechs: Number(techStats.total_techs ?? 0),
      totalInterruptsRecovered: Number(callStats.interrupts ?? 0),
      avgTtfaMs: callStats.avg_ttfa === null ? null : Math.round(Number(callStats.avg_ttfa)),
      avgTtftMs: callStats.avg_ttft === null ? null : Math.round(Number(callStats.avg_ttft)),
    };
  }
}

export const db = new DispatchDatabase(config.DATABASE_PATH);
