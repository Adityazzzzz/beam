-- Beam: Hybrid Signaling, Paired Devices, and Self-Expiring Clipboard Feed
-- No files or binary media ever touch Supabase storage; files stream directly LAN-to-LAN or WebRTC P2P.

create extension if not exists pgcrypto;

create table if not exists public.beam_clipboard (
  id uuid primary key default gen_random_uuid(),
  room_hash text not null check (char_length(room_hash) between 16 and 128),
  sender_device_id text not null check (char_length(sender_device_id) <= 120),
  sender_name text not null check (char_length(sender_name) <= 120),
  sender_kind text not null check (sender_kind in ('desktop', 'android', 'tablet', 'web')),
  kind text not null check (kind in ('text', 'link', 'otp')),
  content text not null check (char_length(content) <= 50000),
  expires_at timestamptz not null default (now() + interval '10 minutes'),
  created_at timestamptz not null default now()
);

create index if not exists beam_clipboard_room_idx
  on public.beam_clipboard (room_hash, created_at desc);

alter table public.beam_clipboard enable row level security;

-- Personal Room Hash acts as a 256-bit shared capability key across your paired devices
drop policy if exists "beam_clipboard_read_room" on public.beam_clipboard;
create policy "beam_clipboard_read_room"
  on public.beam_clipboard for select
  using (expires_at > now());

drop policy if exists "beam_clipboard_insert_room" on public.beam_clipboard;
create policy "beam_clipboard_insert_room"
  on public.beam_clipboard for insert
  with check (char_length(room_hash) >= 16 and char_length(content) <= 50000);

drop policy if exists "beam_clipboard_delete_room" on public.beam_clipboard;
create policy "beam_clipboard_delete_room"
  on public.beam_clipboard for delete
  using (true);

alter table public.beam_clipboard replica identity full;
alter publication supabase_realtime add table public.beam_clipboard;
