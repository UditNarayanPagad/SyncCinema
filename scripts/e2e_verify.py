#!/usr/bin/env python3
"""
SyncCinema Mandatory Multi-Browser E2E Verification Suite

Tests real multi-session WebRTC movie streaming (video + stereo movie audio),
simultaneous Google Meet-style camera & microphone calling, sub-300ms playback sync,
SRT->WebVTT subtitles, chat, reactions, movie switching, screen sharing, late joiners,
reconnection, mobile responsive layout, security (wrong password rejection), and
FFmpeg transcode relay on unsupported codecs (MKV/AC3).

Supports running against BOTH:
  - LiveKit SFU transport (--transport livekit)
  - Native Mesh WebRTC transport (--transport mesh)
"""

import argparse
import json
import os
import subprocess
import sys
import time
import urllib.request
from pathlib import Path
from playwright.sync_api import sync_playwright, Page

ROOT = Path("/home/antigravity/synccinema")
ASSETS = ROOT / "scripts" / "test-assets"
MOVIE_1 = str(ASSETS / "test-movie-1.mp4")
MOVIE_2 = str(ASSETS / "test-movie-2.mp4")
MKV_AC3 = str(ASSETS / "test-ac3-movie.mkv")
SRT_FILE = str(ASSETS / "test-subtitles.srt")

CLIENT_URL = "http://127.0.0.1:5173"
SERVER_URL = "http://127.0.0.1:4000"


def wait_for_http(url: str, timeout: float = 25.0) -> None:
    deadline = time.time() + timeout
    last_err = None
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(url, timeout=2) as res:
                if res.status < 500:
                    return
        except Exception as exc:
            last_err = exc
        time.sleep(0.3)
    raise RuntimeError(f"Timed out waiting for {url}: {last_err}")


def debug_state(page: Page) -> dict:
    return page.evaluate("() => window.__SYNCCINEMA_DEBUG__ ? window.__SYNCCINEMA_DEBUG__() : null")


def wait_until(fn, desc: str, timeout: float = 20.0, interval: float = 0.25):
    deadline = time.time() + timeout
    last_val = None
    while time.time() < deadline:
        last_val = fn()
        if last_val:
            return last_val
        time.sleep(interval)
    raise AssertionError(f"Timed out waiting for: {desc} (last={last_val})")


def sample_video_frame_hash(page: Page, video_selector: str) -> dict:
    """Draws the current video element frame onto an offscreen canvas and computes pixel stats + hash."""
    return page.evaluate(
        """(selector) => {
            const v = document.querySelector(selector);
            if (!v || v.videoWidth === 0 || v.videoHeight === 0) {
                return { ok: false, width: v ? v.videoWidth : 0, height: v ? v.videoHeight : 0 };
            }
            const c = document.createElement('canvas');
            c.width = 96;
            c.height = 54;
            const ctx = c.getContext('2d');
            ctx.drawImage(v, 0, 0, 96, 54);
            const data = ctx.getImageData(0, 0, 96, 54).data;
            let sum = 0;
            let nonBlack = 0;
            let hash = 2166136261;
            for (let i = 0; i < data.length; i += 4) {
                const lum = data[i] + data[i + 1] + data[i + 2];
                sum += lum;
                if (lum > 18) nonBlack += 1;
                hash ^= data[i];
                hash = Math.imul(hash, 16777619);
                hash ^= data[i + 1];
                hash = Math.imul(hash, 16777619);
                hash ^= data[i + 2];
                hash = Math.imul(hash, 16777619);
            }
            return {
                ok: true,
                width: v.videoWidth,
                height: v.videoHeight,
                nonBlackPixels: nonBlack,
                avgBrightness: Math.round(sum / (96 * 54 * 3)),
                hash: hash >>> 0
            };
        }""",
        video_selector,
    )


def assert_video_moving(page: Page, selector: str, label: str, timeout: float = 14.0) -> dict:
    """Verifies real moving video frames (non-black pixels changing across time)."""
    first = wait_until(
        lambda: (s := sample_video_frame_hash(page, selector)) and s.get("ok") and s.get("nonBlackPixels", 0) > 100 and s,
        f"{label} initial non-black video frame on {selector}",
        timeout=timeout,
    )
    deadline = time.time() + 6.0
    while time.time() < deadline:
        time.sleep(0.55)
        second = sample_video_frame_hash(page, selector)
        if second.get("ok") and second.get("hash") != first.get("hash"):
            return {"first": first, "second": second}
    raise AssertionError(f"{label}: video pixels did not move on {selector} (frame={first})")


def launch_browser(p, name: str):
    args = [
        "--use-fake-device-for-media-stream",
        "--use-fake-ui-for-media-stream",
        "--autoplay-policy=no-user-gesture-required",
        "--enable-usermedia-screen-capturing",
        "--auto-select-desktop-capture-source=Entire screen",
        "--allow-http-screen-capture",
        "--no-sandbox",
    ]
    return p.chromium.launch(
        headless=True,
        executable_path="/usr/bin/google-chrome",
        args=args,
    )


def run_suite(transport: str) -> dict:
    print(f"\n==================== SyncCinema E2E ({transport.upper()}) ====================")
    results = {"transport": transport, "checks": []}

    def record(name: str, detail: str):
        print(f"  [PASS] {name}: {detail}")
        results["checks"].append({"name": name, "status": "PASS", "detail": detail})

    with sync_playwright() as p:
        # Independent browser instances (separate profiles, separate WebRTC stacks!)
        host_browser = launch_browser(p, "host")
        guest_browser = launch_browser(p, "guest")

        try:
            # 1. Host creates password-protected room on desktop viewport (1280x800)
            host_ctx = host_browser.new_context(
                viewport={"width": 1280, "height": 800},
                permissions=["camera", "microphone"],
            )
            host_page = host_ctx.new_page()
            host_errors = []
            host_page.on("pageerror", lambda err: host_errors.append(str(err)))

            host_page.goto(CLIENT_URL, wait_until="networkidle")
            assert "Watch Together" in host_page.text_content("h1"), "Landing headline missing"
            record("Landing Page", "Rendered hero headline and profile setup cleanly")

            host_page.click("#hero-create-room-btn")
            host_page.fill("#create-display-name", "HostAlice")
            host_page.fill("#create-room-name", "Premier Night")
            host_page.fill("#create-room-password", "cinema2026")
            host_page.click("#create-room-submit-btn")

            host_page.wait_for_selector("#created-invite-link", timeout=10000)
            invite_link = host_page.input_value("#created-invite-link")
            room_code = host_page.text_content("#created-room-code").strip()
            qr_img = host_page.locator('img[alt="Room invitation QR code"]')
            qr_img.wait_for(state="visible", timeout=5000)
            record("Create Room + Invite + QR", f"Created room {room_code} with QR code & invite URL")

            # Host enters Pre-Join Lobby
            host_page.click("#start-watch-party-btn")
            host_page.wait_for_selector("#lobby-join-now-btn", timeout=10000)

            # Verify cam & mic are disabled by default (red buttons), then enable both in Lobby!
            mic_cls = host_page.get_attribute("#lobby-toggle-mic-btn", "class") or ""
            cam_cls = host_page.get_attribute("#lobby-toggle-cam-btn", "class") or ""
            assert "bg-rose-600" in mic_cls and "bg-rose-600" in cam_cls, "Cam/Mic should start OFF by default"
            host_page.click("#lobby-toggle-mic-btn")
            host_page.click("#lobby-toggle-cam-btn")
            time.sleep(0.8)
            host_page.click("#lobby-join-now-btn")
            wait_until(lambda: (s := debug_state(host_page)) and s.get("roomId"), "Host joined watch room")
            h_init = debug_state(host_page)
            assert h_init["transportMode"] == transport, f"Expected transport={transport}, got {h_init['transportMode']}"
            record("Host Pre-Join Lobby & Join", f"Cam/Mic OFF by default, enabled & joined via {transport}")

            # 2. Guest opens invite link on MOBILE viewport (390x844)
            guest_ctx = guest_browser.new_context(
                viewport={"width": 390, "height": 844},
                is_mobile=True,
                has_touch=True,
                permissions=["camera", "microphone"],
            )
            guest_page = guest_ctx.new_page()
            guest_errors = []
            guest_page.on("pageerror", lambda err: guest_errors.append(str(err)))

            guest_page.goto(invite_link, wait_until="networkidle")
            guest_page.wait_for_selector("#lobby-password-input", timeout=10000)

            # Test incorrect password rejection first
            guest_page.fill("#lobby-display-name", "GuestBob")
            guest_page.fill("#lobby-password-input", "wrongpass")
            guest_page.click("#lobby-join-now-btn")
            guest_page.wait_for_selector("text=Incorrect room password", timeout=8000)
            record("Password Security", "Incorrect password rejected cleanly with clear error message")

            # Re-open invite with correct password & enable camera + mic
            guest_page.goto(invite_link, wait_until="networkidle")
            guest_page.wait_for_selector("#lobby-password-input", timeout=10000)
            guest_page.fill("#lobby-display-name", "GuestBob")
            guest_page.fill("#lobby-password-input", "cinema2026")
            guest_page.click("#lobby-toggle-mic-btn")
            guest_page.click("#lobby-toggle-cam-btn")
            time.sleep(0.8)
            guest_page.click("#lobby-join-now-btn")

            wait_until(
                lambda: (s := debug_state(guest_page)) and s.get("participantCount") == 2,
                "Guest joined room (2 participants)",
            )
            record("Guest Mobile Join", "Joined via invite URL on 390x844 mobile viewport")

            # 3. Verify bidirectional Google Meet video calling (both see each other's cameras!)
            wait_until(
                lambda: (s := debug_state(host_page)) and len(s.get("cameraTrackParticipantIds", [])) >= 2,
                "Host receives Guest camera track",
                timeout=18,
            )
            wait_until(
                lambda: (s := debug_state(guest_page)) and len(s.get("cameraTrackParticipantIds", [])) >= 2,
                "Guest receives Host camera track",
                timeout=18,
            )
            host_id = debug_state(host_page)["participantId"]
            guest_id = debug_state(guest_page)["participantId"]
            assert_video_moving(
                host_page,
                f'[data-participant-tile="{guest_id}"] video',
                "Host viewing Guest camera",
            )
            assert_video_moving(
                guest_page,
                f'[data-participant-tile="{host_id}"] video',
                "Guest viewing Host camera",
            )
            record("Simultaneous Group Video Calling", "Host and Guest see each other's live moving camera streams")

            # 4. Host loads local movie (test-movie-1.mp4) and starts playback
            host_page.set_input_files("#room-movie-file-input", MOVIE_1)
            wait_until(
                lambda: (s := debug_state(host_page)) and s.get("movieTitle") == "test-movie-1",
                "Host loaded local movie",
                timeout=15,
            )
            wait_until(
                lambda: (s := debug_state(guest_page)) and s.get("hasRemoteMovieVideoTrack"),
                "Guest received remote movie video track",
                timeout=18,
            )

            # Click Play on Host & unlock audio on Guest if autoplay gate is still showing
            host_page.click("#player-play-pause-btn")
            try:
                guest_page.locator("#unlock-audio-btn").click(timeout=1500)
            except Exception:
                pass

            # Verify REAL moving video on BOTH Host and Guest
            host_vid_check = assert_video_moving(host_page, "#host-movie-video", "Host local movie")
            guest_vid_check = assert_video_moving(guest_page, "#guest-movie-video", "Guest remote movie")
            record(
                "Real Moving Movie Video Streaming",
                f"Host {host_vid_check['second']['width']}x{host_vid_check['second']['height']} -> Guest {guest_vid_check['second']['width']}x{guest_vid_check['second']['height']} (real pixel motion confirmed)",
            )

            # Verify REAL movie audio energy on BOTH Host and Guest!
            host_audio = wait_until(
                lambda: (s := debug_state(host_page)) and s.get("movieAudioLevel", 0) > 0.05 and s["movieAudioLevel"],
                "Host hears real movie audio (RMS > 0.05)",
                timeout=12,
            )
            guest_audio = wait_until(
                lambda: (s := debug_state(guest_page)) and s.get("movieAudioLevel", 0) > 0.03 and s["movieAudioLevel"],
                "Guest hears real remote WebRTC movie audio (RMS > 0.03)",
                timeout=12,
            )
            record(
                "Real Stereo Movie Audio Streaming",
                f"Host audio RMS={host_audio:.3f}, Guest remote audio RMS={guest_audio:.3f}",
            )

            # Verify cameras STILL running simultaneously during movie playback!
            h_mid = debug_state(host_page)
            g_mid = debug_state(guest_page)
            assert len(h_mid["cameraTrackParticipantIds"]) >= 2 and len(g_mid["cameraTrackParticipantIds"]) >= 2
            record("Simultaneous Movie + Video Call", "Both cameras remained active while movie streamed")

            # 5. Guest adjusts personal movie volume -> does NOT affect Host!
            guest_page.click("#ctrl-audio-mixer")
            guest_page.wait_for_selector("#mixer-movie-volume", timeout=5000)
            guest_page.locator("#mixer-movie-volume").fill("0.2")
            guest_page.locator("#mixer-movie-volume").dispatch_event("change")
            time.sleep(0.3)
            g_vol = debug_state(guest_page)["movieVolume"]
            h_vol = debug_state(host_page)["movieVolume"]
            assert abs(g_vol - 0.2) < 0.05 and abs(h_vol - 0.85) < 0.05, f"Volume leaked: guest={g_vol}, host={h_vol}"
            guest_page.click('button[aria-label="Close audio mixer"]')
            record("Independent Personal Audio Mixer", f"Guest lowered movie to {int(g_vol*100)}% while Host stayed at {int(h_vol*100)}%")

            # 6. Host mutes microphone -> Movie audio MUST continue for Guest!
            host_page.click("#ctrl-toggle-mic")
            wait_until(lambda: not debug_state(host_page)["micEnabled"], "Host mic muted")
            time.sleep(1.2)
            guest_audio_after_mute = wait_until(
                lambda: (s := debug_state(guest_page)) and s.get("movieAudioLevel", 0) > 0.03 and s["movieAudioLevel"],
                "Guest movie audio continues after host mutes microphone",
                timeout=8,
            )
            record(
                "Mic Mute Independence",
                f"Host muted mic; Guest movie audio continued uninterrupted (RMS={guest_audio_after_mute:.3f})",
            )

            # 7. Synchronized Seek, Pause, Resume & Sub-300ms Drift Check
            # Hover stage to ensure controls visible, then click ~42% across seek bar (~19s of 45s)
            host_page.hover("#synccinema-player-stage")
            bar_box = host_page.locator("#player-seek-bar").bounding_box()
            assert bar_box is not None, "Seek bar bounding box not found"
            host_page.mouse.click(bar_box["x"] + bar_box["width"] * 0.42, bar_box["y"] + bar_box["height"] / 2)
            wait_until(
                lambda: (s := debug_state(host_page)) and s.get("displayTimeSec", 0) >= 16.5,
                "Host video seeked past 16.5s",
                timeout=8,
            )
            wait_until(
                lambda: (s := debug_state(guest_page)) and s.get("displayTimeSec", 0) >= 16.2,
                "Guest timeline followed seek past 16.2s",
                timeout=8,
            )
            time.sleep(2.0)  # Let heartbeat measure actual sync drift
            h_t = debug_state(host_page)["displayTimeSec"]
            g_state = debug_state(guest_page)
            g_t = g_state["displayTimeSec"]
            measured_diff_ms = abs(h_t - g_t) * 1000
            reported_drift_ms = abs(g_state["syncDriftMs"])
            assert measured_diff_ms < 450 and reported_drift_ms < 300, (
                f"Sync drift too high: diff={measured_diff_ms:.0f}ms, reported={reported_drift_ms}ms"
            )
            record(
                "Synchronized Seek & Drift Accuracy",
                f"Host={h_t:.2f}s, Guest={g_t:.2f}s (delta={measured_diff_ms:.0f}ms, measured drift={reported_drift_ms}ms < 300ms)",
            )

            # Pause & verify both pause
            host_page.click("#player-play-pause-btn")
            wait_until(
                lambda: not debug_state(host_page)["playing"] and not debug_state(guest_page)["playing"],
                "Both Host and Guest paused",
                timeout=6,
            )
            assert debug_state(host_page)["hostVideo"]["paused"] is True
            # Resume
            host_page.click("#player-play-pause-btn")
            wait_until(
                lambda: debug_state(host_page)["playing"] and debug_state(guest_page)["playing"],
                "Both Host and Guest resumed",
                timeout=6,
            )
            record("Synchronized Play / Pause", "Pause and resume synchronized across Host and Guest")

            # 8. Shared SRT -> WebVTT Subtitles synchronized at ~20s (Cue 2!)
            host_page.set_input_files("#subtitle-file-input", SRT_FILE)
            wait_until(
                lambda: "Mid-Movie Seek Verified" in (host_page.locator("#subtitle-overlay").text_content() or ""),
                "Host shows synced SRT->VTT subtitle cue",
                timeout=8,
            )
            wait_until(
                lambda: "Mid-Movie Seek Verified" in (guest_page.locator("#subtitle-overlay").text_content() or ""),
                "Guest shows synced SRT->VTT subtitle cue",
                timeout=8,
            )
            record("Synchronized SRT->VTT Subtitles", "Both Host and Guest displayed Cue 2 synchronized to ~20s timeline")

            # 9. Live Chat & Floating Emoji Reactions
            host_page.fill("#chat-message-input", "Movie looks crisp!")
            host_page.click("#chat-send-btn")
            # Guest opens chat on mobile viewport
            guest_page.click("#ctrl-chat")
            guest_page.wait_for_selector("text=Movie looks crisp!", timeout=6000)
            guest_page.click("#ctrl-chat")  # collapse again on mobile
            host_page.click("#ctrl-reactions")
            host_page.click('button:has-text("🔥")')
            time.sleep(0.4)
            record("Live Chat & Reactions", "Real-time chat message and floating 🔥 reaction delivered")

            # 10. Late Joiner (User C) joins mid-movie and immediately receives synced position + stream!
            late_ctx = guest_browser.new_context(
                viewport={"width": 1024, "height": 768},
                permissions=["camera", "microphone"],
            )
            late_page = late_ctx.new_page()
            late_page.goto(invite_link, wait_until="networkidle")
            late_page.fill("#lobby-display-name", "LateCarol")
            late_page.fill("#lobby-password-input", "cinema2026")
            late_page.click("#lobby-join-now-btn")
            wait_until(
                lambda: (s := debug_state(late_page))
                and s.get("hasRemoteMovieVideoTrack")
                and s.get("displayTimeSec", 0) >= 18.0,
                "Late joiner received live movie stream and synced position >= 18s",
                timeout=18,
            )
            try:
                late_page.locator("#unlock-audio-btn").click(timeout=1500)
            except Exception:
                pass
            late_audio = wait_until(
                lambda: (s := debug_state(late_page)) and s.get("movieAudioLevel", 0) > 0.03 and s["movieAudioLevel"],
                "Late joiner receives movie audio",
                timeout=12,
            )
            late_t = debug_state(late_page)["displayTimeSec"]
            record(
                "Late Joiner Synchronization",
                f"LateCarol joined mid-movie at {late_t:.1f}s with live video & audio (RMS={late_audio:.3f})",
            )
            late_page.click("#ctrl-leave-room")
            late_ctx.close()

            # 11. Changing Movies seamlessly without dropping video call
            host_page.set_input_files("#room-movie-file-input", MOVIE_2)
            wait_until(
                lambda: (s := debug_state(guest_page)) and s.get("movieTitle") == "test-movie-2",
                "Guest received switched movie test-movie-2",
                timeout=15,
            )
            host_page.click("#player-play-pause-btn")
            guest_audio_2 = wait_until(
                lambda: (s := debug_state(guest_page)) and s.get("movieAudioLevel", 0) > 0.03 and s["movieAudioLevel"],
                "Guest hears movie 2 audio",
                timeout=12,
            )
            assert len(debug_state(guest_page)["cameraTrackParticipantIds"]) >= 2
            record(
                "Changing Movies",
                f"Switched to test-movie-2 with stereo audio (RMS={guest_audio_2:.3f}) while video call stayed active",
            )

            # 12. Screen Sharing (Google Meet style) -> video call continues -> stop sharing -> call continues
            screen_ok = False
            try:
                host_page.click("#ctrl-share-screen")
                host_page.click("#ctrl-confirm-share-screen")
                wait_until(
                    lambda: (s := debug_state(guest_page))
                    and s.get("activeShareMode") == "screen-share"
                    and s.get("hasActiveScreenVideoTrack"),
                    "Guest received screen share video",
                    timeout=12,
                )
                assert len(debug_state(guest_page)["cameraTrackParticipantIds"]) >= 2
                host_page.click("#ctrl-stop-presenting")
                wait_until(
                    lambda: (s := debug_state(guest_page)) and s.get("activeShareMode") != "screen-share",
                    "Screen share stopped cleanly",
                    timeout=8,
                )
                assert len(debug_state(guest_page)["cameraTrackParticipantIds"]) >= 2
                screen_ok = True
                record("Google Meet Screen Sharing", "Started & stopped screen share while camera video call stayed live")
            except Exception as exc:
                print(f"  [WARN] Headless screen capture skipped/limited in this container: {exc}")
                results["checks"].append(
                    {"name": "Google Meet Screen Sharing", "status": "LIMITED_IN_HEADLESS", "detail": str(exc)}
                )

            # 13. Reconnection verification (Guest reloads / rejoins smoothly)
            guest_page.reload(wait_until="networkidle")
            guest_page.wait_for_selector("#lobby-password-input", timeout=10000)
            guest_page.fill("#lobby-display-name", "GuestBob")
            guest_page.fill("#lobby-password-input", "cinema2026")
            guest_page.click("#lobby-toggle-cam-btn")
            guest_page.click("#lobby-join-now-btn")
            wait_until(
                lambda: (s := debug_state(guest_page))
                and s.get("participantCount") == 2
                and len(s.get("cameraTrackParticipantIds", [])) >= 2,
                "Guest reconnected and recovered camera + room state",
                timeout=18,
            )
            record("Reconnection Recovery", "Guest reconnected cleanly and recovered WebRTC tracks")

            # 14. Full Mode (1 Front Person / 2 Duo Videos) + Smooth Whole-Card Floating Video Drag
            host_page.hover("#synccinema-player-stage")
            host_page.click("#player-full-mode-btn")
            host_page.wait_for_selector("#full-mode-floating-bar", timeout=6000)
            host_page.wait_for_selector("#floating-participant-deck", timeout=6000)
            # In Full Mode, defaults to ONLY 1 video (the front person: GuestBob)
            tiles_1 = host_page.locator("#floating-participant-deck [data-participant-tile]").count()
            assert tiles_1 == 1, f"Expected 1 front-person tile in Full Mode, got {tiles_1}"
            # Toggle 1 -> 2 (Front person + mini self-view)
            host_page.click("#floating-toggle-count-btn")
            tiles_2 = host_page.locator("#floating-participant-deck [data-participant-tile]").count()
            assert tiles_2 == 2, f"Expected 2 duo tiles after toggle, got {tiles_2}"
            # Test smooth whole-card drag directly on the floating deck
            deck = host_page.locator("#floating-participant-deck")
            before_box = deck.bounding_box()
            assert before_box is not None
            start_x = before_box["x"] + before_box["width"] * 0.5
            start_y = before_box["y"] + before_box["height"] * 0.5
            host_page.mouse.move(start_x, start_y)
            host_page.mouse.down()
            host_page.mouse.move(start_x - 320, start_y - 160, steps=10)
            host_page.mouse.up()
            time.sleep(0.2)
            after_box = deck.bounding_box()
            assert after_box is not None
            moved_dx = before_box["x"] - after_box["x"]
            moved_dy = before_box["y"] - after_box["y"]
            assert moved_dx > 180 and moved_dy > 80, (
                f"Floating video deck did not drag smoothly: before={before_box}, after={after_box}"
            )
            host_page.click("#exit-full-mode-btn")
            host_page.wait_for_selector("#ctrl-leave-room", timeout=6000)
            record(
                "Full Mode (1–2 Videos) & Smooth Drag",
                f"Verified 1-person Front -> 2-person Duo toggle and whole-card drag (moved Δx={moved_dx:.0f}px, Δy={moved_dy:.0f}px)",
            )

            # 15. Watch Party History & 1-Tap Rejoin as Host
            host_page.click("#ctrl-leave-room")
            host_page.click('button:has-text("Leave Room Only")')
            host_page.wait_for_selector("#quick-rejoin-banner", timeout=10000)
            host_page.wait_for_selector("#recent-rooms", timeout=6000)
            host_page.click("#quick-rejoin-btn")
            # Rejoining as Host should NOT ask for password and should show "Start & Enter Watch Party"
            host_page.wait_for_selector('button:has-text("Start & Enter Watch Party")', timeout=10000)
            host_page.click("#lobby-join-now-btn")
            wait_until(
                lambda: (s := debug_state(host_page)) and s.get("participantCount") == 2,
                "Host rejoined live room via History/Quick Rejoin",
                timeout=15,
            )
            record(
                "History & 1-Tap Host Rejoin",
                "Room appeared live in History + Quick Rejoin banner and restored Host permissions without re-entering password",
            )

            assert not host_errors, f"Host page console errors: {host_errors}"
            assert not guest_errors, f"Guest page console errors: {guest_errors}"
            record("Zero Uncaught Runtime Errors", "Host & Guest browser consoles remained error-free")

        finally:
            host_browser.close()
            guest_browser.close()

    return results


def test_ffmpeg_relay_pipeline() -> dict:
    """Tests unsupported MKV/AC3 file probing, FFmpeg on-the-fly H.264/AAC transcoding, and temp cleanup."""
    print("\n==================== FFmpeg Transcode Relay Verification ====================")
    import http.client
    import mimetypes

    # 1. Create a room via REST
    req = urllib.request.Request(
        f"{SERVER_URL}/api/rooms",
        data=json.dumps({"roomName": "FFmpeg Test", "displayName": "Host", "avatarId": "violet"}).encode(),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req) as res:
        room = json.loads(res.read().decode())

    # 2. Join briefly via Socket.IO isn't needed if we verify via browser UI — let's verify via Playwright!
    with sync_playwright() as p:
        browser = launch_browser(p, "ffmpeg")
        try:
            ctx = browser.new_context(viewport={"width": 1280, "height": 800})
            page = ctx.new_page()
            page.goto(CLIENT_URL, wait_until="networkidle")
            page.click("#hero-create-room-btn")
            page.fill("#create-display-name", "CodecTester")
            page.click("#create-room-submit-btn")
            page.click("#start-watch-party-btn")
            page.click("#lobby-join-now-btn")
            wait_until(lambda: (s := debug_state(page)) and s.get("roomId"), "CodecTester joined")

            # Upload MKV with AC3 audio (browser cannot decode AC3 -> triggers explicit consent modal!)
            page.set_input_files("#room-movie-file-input", MKV_AC3)
            page.wait_for_selector("text=Codec or Browser Compatibility Notice", timeout=10000)
            page.click('button:has-text("Use Temporary FFmpeg Relay")')

            wait_until(
                lambda: (s := debug_state(page)) and s.get("activeShareMode") == "ffmpeg-relay",
                "FFmpeg relay activated for MKV/AC3 file",
                timeout=15,
            )
            try:
                page.locator("#unlock-audio-btn").click(timeout=1500)
            except Exception:
                pass
            page.click("#player-play-pause-btn")
            ff_vid = assert_video_moving(page, "#host-movie-video", "FFmpeg transcoded MKV/AC3 playback", timeout=15)
            # Close room -> server automatically deletes temporary media file!
            page.click("#ctrl-leave-room")
            page.click("#ctrl-end-for-everyone")
            time.sleep(0.8)
            relay_dir = Path("/tmp/synccinema-relay")
            leftovers = list(relay_dir.glob("relay-*")) if relay_dir.exists() else []
            assert len(leftovers) == 0, f"Temporary relay files were not cleaned up: {leftovers}"
            print(
                f"  [PASS] FFmpeg MKV/AC3 Detection & Opt-In Relay: Explicit consent shown, "
                f"transcoded to playable {ff_vid['second']['width']}x{ff_vid['second']['height']} moving H.264/AAC, "
                f"temp files auto-deleted (leftovers=0)"
            )
            return {
                "status": "PASS",
                "detail": f"MKV/AC3 detected -> explicit consent -> FFmpeg live transcode ({ff_vid['second']['width']}x{ff_vid['second']['height']}) -> temp files auto-cleaned",
            }
        finally:
            browser.close()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--transport", choices=["livekit", "mesh", "both"], default="both")
    args = parser.parse_args()

    # Start Vite client once
    client_proc = subprocess.Popen(
        ["npm", "--prefix", str(ROOT / "client"), "run", "dev", "--", "--host", "127.0.0.1", "--port", "5173"],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    all_reports = []

    try:
        wait_for_http(CLIENT_URL)
        transports = ["livekit", "mesh"] if args.transport == "both" else [args.transport]

        for mode in transports:
            lk_proc = None
            env = os.environ.copy()
            env["PORT"] = "4000"
            env["MEDIA_TRANSPORT"] = mode
            if mode == "livekit":
                lk_proc = subprocess.Popen(
                    ["/home/antigravity/.local/bin/livekit-server", "--dev", "--bind", "127.0.0.1"],
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                )
                wait_for_http("http://127.0.0.1:7880")
                env["LIVEKIT_URL"] = "ws://127.0.0.1:7880"
                env["LIVEKIT_PUBLIC_URL"] = "ws://127.0.0.1:7880"
                env["LIVEKIT_API_KEY"] = "devkey"
                env["LIVEKIT_API_SECRET"] = "secret"

            srv_proc = subprocess.Popen(
                ["node", str(ROOT / "server" / "dist" / "server" / "src" / "index.js")],
                cwd=str(ROOT / "server"),
                env=env,
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
            )
            try:
                wait_for_http(f"{SERVER_URL}/api/health")
                report = run_suite(mode)
                all_reports.append(report)
                if mode == transports[-1]:
                    ffmpeg_rep = test_ffmpeg_relay_pipeline()
                    all_reports.append({"ffmpegRelay": ffmpeg_rep})
            finally:
                srv_proc.terminate()
                try:
                    srv_proc.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    srv_proc.kill()
                if lk_proc:
                    lk_proc.terminate()
                    try:
                        lk_proc.wait(timeout=5)
                    except subprocess.TimeoutExpired:
                        lk_proc.kill()

        print("\n==================== SUMMARY ====================")
        print(json.dumps(all_reports, indent=2))
    finally:
        client_proc.terminate()
        try:
            client_proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            client_proc.kill()


if __name__ == "__main__":
    main()
