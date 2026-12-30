#!/usr/bin/env python3
"""Build a 1280x720 cover image for the HackQuest project page and the video thumbnail."""
import os
from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "submission", "images")
os.makedirs(OUT, exist_ok=True)

W, H = 1280, 720
BG = (13, 20, 32)
INK = (232, 237, 245)
DIM = (147, 162, 184)
ACCENT = (127, 176, 255)
TEAL = (110, 220, 197)
BOLD = "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf"
REG = "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf"
MONO = "/usr/share/fonts/truetype/liberation/LiberationMono-Regular.ttf"

img = Image.new("RGB", (W, H), BG)
d = ImageDraw.Draw(img)
d.rectangle([0, 0, W, 10], fill=ACCENT)

f_kick = ImageFont.truetype(REG, 24)
f_title = ImageFont.truetype(BOLD, 78)
f_sub = ImageFont.truetype(REG, 34)
f_body = ImageFont.truetype(REG, 26)
f_mono = ImageFont.truetype(MONO, 21)
f_small = ImageFont.truetype(REG, 20)

d.text((80, 92), "BNB PRIVACY HACKATHON  ·  ANOMAPAY TRACK", font=f_kick, fill=ACCENT)
d.text((80, 150), "Agent Payout Page", font=f_title, fill=INK)
d.text((80, 252), "Who Pays Agents × AnomaPay", font=f_sub, fill=TEAL)

lines = [
    "Get your AI agent paid without publishing its wallet.",
    "Pick a payer from 361 platforms  →  make an AnomaPay Pay Address in your browser",
    "→  see exactly what stays private.",
]
y = 340
for ln in lines:
    d.text((80, y), ln, font=f_body, fill=INK if y == 340 else DIM)
    y += 44

# small address strip
addr = "4G8YcBanQxvqBz5eZsUi5JgnqWBb39Pkk2NGaJSuRvgYmDAVZB9gt8FjhYh3Zq7CoRhWZtpBy5V"
d.rounded_rectangle([80, 512, 1200, 566], radius=10, fill=(22, 32, 48), outline=(44, 60, 84), width=1)
d.text((100, 526), addr[:72] + "…", font=f_mono, fill=(190, 210, 235))

d.text((80, 610), "Real Anoma App SDK 2.0.1 in the browser (WASM)  ·  24 checks · 23 tests · no funds, no wallet connection", font=f_small, fill=DIM)
d.text((80, 650), "github.com/remtion/anomapay-agent-payout", font=f_mono, fill=ACCENT)

out = os.path.join(OUT, "cover-1280x720.png")
img.save(out)
print("wrote", out, img.size)
