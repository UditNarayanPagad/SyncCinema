import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { config } from './config.js';

let client: SupabaseClient | null = null;

if (config.supabase.url && config.supabase.serviceKey) {
  client = createClient(config.supabase.url, config.supabase.serviceKey, {
    auth: { persistSession: false },
  });
}

export function isSupabaseEnabled(): boolean {
  return client !== null;
}

export async function logRoomEvent(event: {
  roomId: string;
  roomCode: string;
  eventType: 'created' | 'ended';
  roomName: string;
  participantCount: number;
}): Promise<void> {
  if (!client) return;
  try {
    await client.from('room_sessions').insert({
      room_id: event.roomId,
      room_code: event.roomCode,
      event_type: event.eventType,
      room_name: event.roomName,
      participant_count: event.participantCount,
      created_at: new Date().toISOString(),
    });
  } catch {
    // Non-blocking: persistence is optional and must never disrupt active rooms.
  }
}
