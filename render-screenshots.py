#!/usr/bin/env python3
"""Fallback screenshot renderer.

Preferred path is shots.mjs (headless Chrome capture of the running app).
On VMs where no GUI/headless browser can start, this draws the same four
screens with PIL from real engine state: it runs the app's own duel engine,
leaderboard and version comparison in Node and renders exactly those numbers
(seed arena-7, Marge vs Taktik, steps 20/44) in the app's visual system.
"""
import json, pathlib, subprocess, textwrap
from PIL import Image, ImageDraw, ImageFont

ROOT = pathlib.Path(__file__).resolve().parent
NODE_SNIPPET = """
import { runDuel } from './game/src/duel-engine.js';
import { runLeaderboardRoundRobin, compareBotVersions } from './game/src/leaderboard.js';
import { BOT_LIST, VERSION_LIST } from './game/src/bots.js';
const duel = runDuel('marge', 'taktik', 'arena-7');
const board = runLeaderboardRoundRobin('arena-7', 4);
const cmp = compareBotVersions('taktik-v1', 'taktik-v2', 'arena-7', 8);
const changedTotal = cmp.changedOrders.length;
cmp.changedOrders = cmp.changedOrders.slice()
  .sort((x, y) => Math.abs(y.profitDifference) - Math.abs(x.profitDifference)).slice(0, 8);
const names = {};
for (const b of [...BOT_LIST, ...VERSION_LIST]) names[b.id] = { name: b.name, tagline: b.tagline };
console.log(JSON.stringify({ duel, board: { duelCount: board.duelCount, table: board.table },
  cmp, changedTotal, names }));
"""
state = json.loads(subprocess.check_output(
    ["node", "--input-type=module", "-e", NODE_SNIPPET], cwd=ROOT, text=True))
DUEL, BOARD, CMP, NAMES = state["duel"], state["board"], state["cmp"], state["names"]

W, H = 1280, 800
BG, PANEL, PANEL2, LINE = (11,16,32), (22,31,61), (28,39,80), (44,58,110)
TEXT, MUTED, FAINT = (242,245,255), (169,182,221), (114,131,179)
AMBER, TEAL, RED, GREEN = (255,176,46), (46,230,200), (255,107,122), (126,231,135)
DARK = (13,20,48)
FDIR = "/usr/share/fonts/truetype/dejavu/"
def font(size, bold=False, mono=False):
    name = ("DejaVuSansMono-Bold" if mono and bold else "DejaVuSansMono" if mono
            else "DejaVuSans-Bold" if bold else "DejaVuSans")
    return ImageFont.truetype(FDIR + name + ".ttf", size)

def canvas():
    img = Image.new("RGB", (W, H), BG)
    d = ImageDraw.Draw(img, "RGBA")
    for i in range(46):  # top glow, like the CSS radial gradient
        d.ellipse([240-i*14, -340-i*8, 1040+i*14, 180+i*8], fill=(34,48,107,3))
    return img, d

def rr(d, box, r, fill, outline=None, width=1):
    d.rounded_rectangle(box, r, fill=fill, outline=outline, width=width)

def text(d, xy, s, size=16, color=TEXT, bold=False, mono=False, anchor="la"):
    d.text(xy, str(s), font=font(size, bold, mono), fill=color, anchor=anchor)

def wrap(d, s, size, width, bold=False):
    words, lines, cur = str(s).split(), [], ""
    for w in words:
        trial = (cur + " " + w).strip()
        if d.textlength(trial, font=font(size, bold)) <= width: cur = trial
        else: lines.append(cur); cur = w
    if cur: lines.append(cur)
    return lines

def wrapped(d, xy, s, size, width, color=MUTED, bold=False, lh=None):
    y = xy[1]
    for line in wrap(d, s, size, width, bold):
        text(d, (xy[0], y), line, size, color, bold); y += lh or size + 5
    return y

def header(d, active):
    text(d, (22, 14), "Bot", 34, TEXT, True)
    text(d, (22 + d.textlength("Bot", font=font(34, True)), 14), "Arena", 34, AMBER, True)
    text(d, (24, 54), "Sealed-bid delivery duels for autonomous bots — replayable from a seed", 15, MUTED)
    rr(d, [880, 14, 1258, 72], 12, DARK, LINE)
    text(d, (898, 20), "SEED", 11, FAINT, True); text(d, (898, 36), DUEL["seed"], 21, TEXT, True, True)
    text(d, (1035, 20), "LOG HASH", 11, FAINT, True); text(d, (1035, 36), DUEL["hash"], 21, AMBER, True, True)
    x = 22
    for tab in ["Arena", "Replay", "Leaderboard", "Versions", "Developer"]:
        w = d.textlength(tab, font=font(16, True)) + 36
        if tab == active: rr(d, [x, 84, x+w, 126], 21, TEXT)
        else: rr(d, [x, 84, x+w, 126], 21, None, LINE)
        text(d, (x+w/2, 94), tab, 16, (16,23,54) if tab == active else TEXT, True, anchor="ma")
        x += w + 8
    rules = ["30 orders", "size 1–5", "ceiling 8–28", "cost 3 / unit", "lowest valid bid wins",
             "Seat A wins ties", "no valid bid → nobody", "24 capacity / playing", "seats swapped in playing 2"]
    x = 22
    for r in rules:
        w = d.textlength(r, font=font(13, True)) + 22
        if x + w > 1258: break
        rr(d, [x, 136, x+w, 164], 14, (28,39,80,190), LINE)
        text(d, (x+w/2, 141), r, 13, MUTED, True, anchor="ma"); x += w + 7

def pill_button(d, x, y, label, fill=PANEL2, color=TEXT, size=15):
    w = d.textlength(label, font=font(size, True)) + 28
    rr(d, [x, y, x+w, y+40], 10, fill, LINE if fill == PANEL2 else fill)
    text(d, (x+w/2, y+9), label, size, color, True, anchor="ma")
    return x + w + 8

def select_box(d, x, y, label, value, w=210):
    text(d, (x, y), label.upper(), 12, MUTED, True)
    rr(d, [x, y+20, x+w, y+62], 10, DARK, LINE)
    text(d, (x+12, y+29), value, 16, TEXT, True)
    text(d, (x+w-24, y+29), "▾", 16, MUTED)
    return x + w + 14

def duel_total_at(step, bot_id):
    move = DUEL["moves"][step]
    total = 0
    if move["playing"] == 2:
        key = "botA" if DUEL["botA"] == bot_id else "botB"
        total += DUEL["totals"][key]["playings"][0]["score"]
    seat = "A" if move["seatBids"]["A"]["botId"] == bot_id else "B"
    return total + move["scoreAfter"][seat]

def bot_card(d, box, seat, step, compact=False):
    move = DUEL["moves"][step]; entry = move["seatBids"][seat]
    bot = NAMES[entry["botId"]]; accent = AMBER if seat == "A" else TEAL
    winner = move["winnerSeat"] == seat
    x0, y0, x1, y1 = box
    rr(d, box, 16, PANEL, accent if winner else (138,90,18) if seat == "A" else (15,110,94), 3 if winner else 2)
    text(d, (x0+20, y0+14), f"SEAT {seat}" + ("  ·  TIE PRIORITY" if seat == "A" else ""), 12, accent, True)
    if winner:
        rr(d, [x1-128, y0+12, x1-16, y0+40], 14, TEXT)
        text(d, (x1-72, y0+17), "★ WINS ORDER", 12, (16,23,54), True, anchor="ma")
    text(d, (x0+20, y0+34), bot["name"], 36 if not compact else 30, TEXT, True)
    wrapped(d, (x0+20, y0+78 if not compact else y0+70), bot["tagline"], 14, x1-x0-40)
    by = y0 + (118 if not compact else 102)
    text(d, (x0+20, by+34), "BID", 13, FAINT, True)
    if entry["bid"] is None:
        text(d, (x0+78, by+8), "PASS", 42, FAINT, True, True)
    else:
        text(d, (x0+78, by), entry["bid"], 60 if not compact else 48, accent, True, True)
        text(d, (x0+78+d.textlength(str(entry["bid"]), font=font(60 if not compact else 48, True, True))+12, by+34),
             "points", 15, MUTED)
    note = ("✓ valid bid" if entry["valid"] else f"✗ {entry['reason']}") + \
           (f"  ·  profit +{move['profit']}" if winner else "")
    text(d, (x0+20, by+72 if not compact else by+58), note, 15, GREEN if entry["valid"] else RED, True)
    cy = y1 - (86 if not compact else 72)
    cap = move["capacityAfter"][seat]
    text(d, (x0+20, cy), "Capacity left", 14, MUTED)
    text(d, (x1-20, cy-2), f"{cap} / 24", 16, TEXT, True, True, anchor="ra")
    rr(d, [x0+20, cy+24, x1-20, cy+36], 6, DARK, LINE)
    if cap: rr(d, [x0+20, cy+24, x0+20+(x1-x0-40)*cap/24, cy+36], 6, accent)
    text(d, (x0+20, cy+46), f"Playing score  {move['scoreAfter'][seat]}", 16, TEXT, True)
    text(d, (x1-20, cy+46), f"Duel total  {duel_total_at(step, entry['botId'])}", 16, accent, True, anchor="ra")

def order_card(d, box, step, compact=False):
    move = DUEL["moves"][step]; x0, y0, x1, y1 = box
    rr(d, box, 16, DARK, LINE)
    cx = (x0+x1)/2
    text(d, (cx, y0+14), f"ORDER {move['orderIndex']+1} / 30  ·  PLAYING {move['playing']} OF 2", 13, FAINT, True, anchor="ma")
    text(d, (cx, y0+38), f"{move['size']}", 72 if not compact else 56, TEXT, True, True, anchor="ma")
    text(d, (cx, y0+(122 if not compact else 102)), "capacity units", 15, MUTED, anchor="ma")
    fy = y0 + (150 if not compact else 128)
    for i, (k, v) in enumerate([("CEILING", move["ceiling"]), ("COST 3×SIZE", move["cost"])]):
        fx = x0+18+i*((x1-x0-36)/2+6); fw = (x1-x0-42)/2
        rr(d, [fx, fy, fx+fw, fy+58], 12, PANEL, LINE)
        text(d, (fx+fw/2, fy+7), k, 11, FAINT, True, anchor="ma")
        text(d, (fx+fw/2, fy+24), v, 26, TEXT, True, True, anchor="ma")
    verdict = ("Nobody wins this order" if move["winnerSeat"] is None
               else f"Seat {move['winnerSeat']} · {NAMES[move['winnerBot']]['name']} wins (+{move['profit']})")
    vy = fy + 70
    for line in wrap(d, verdict, 18, x1-x0-36, True):
        text(d, (cx, vy), line, 18, TEXT, True, anchor="ma"); vy += 23
    why = move["why"]
    for bot_id, info in NAMES.items(): why = why.replace(f"({bot_id})", f"({info['name']})")
    for line in wrap(d, why, 14, x1-x0-36)[:3]:
        text(d, (cx, vy+2), line, 14, MUTED, anchor="ma"); vy += 19

def timeline(d, step, y):
    text(d, (22, y), "ALL 60 MOVES — PLAYING 1 (SEATS AS PICKED) · PLAYING 2 (SEATS SWAPPED)", 12, MUTED, True)
    text(d, (1258, y), "■ Seat A   ■ Seat B   ▨ nobody", 12, MUTED, True, anchor="ra")
    for row in range(2):
        yy = y + 22 + row*32
        text(d, (22, yy+4), f"P{row+1}", 12, MUTED, True, True)
        for i in range(30):
            idx = row*30+i; move = DUEL["moves"][idx]
            x = 56 + i*40
            fill = (90,62,14) if move["winnerSeat"] == "A" else (10,74,64) if move["winnerSeat"] == "B" else DARK
            if idx > step: fill = tuple(int(c*0.45) for c in fill)
            rr(d, [x, yy, x+36, yy+26], 6, fill, TEXT if idx == step else LINE, 3 if idx == step else 1)
            text(d, (x+18, yy+5), i+1, 11, TEXT if idx == step else MUTED, idx == step, True, anchor="ma")

def duel_controls(d, y, step, replay=False):
    x = select_box(d, 22, y, "Bot A", NAMES[DUEL["botA"]]["name"], 180)
    x = select_box(d, x, y, "Bot B", NAMES[DUEL["botB"]]["name"], 180)
    x = select_box(d, x, y, "Seed", DUEL["seed"], 150)
    x = pill_button(d, x, y+20, "Open replay" if replay else "New duel", AMBER, (36,21,0))
    x += 10
    for label in (["↺", "◀ Step", "Step ▶"] if replay else ["↺", "◀ Step", "▶ Play", "Step ▶"]):
        x = pill_button(d, x, y+20, label)
    move = DUEL["moves"][step]
    # move slider (0..59) under the controls, as in the live app
    sy = y + 68
    d.line([22, sy, 1258, sy], fill=LINE, width=4)
    d.line([22, sy, 22 + 1236 * step / 59, sy], fill=AMBER, width=4)
    kx = 22 + 1236 * step / 59
    d.ellipse([kx-8, sy-8, kx+8, sy+8], fill=TEXT)
    text(d, (1258, y+28), f"Move {step+1}/60 · P{move['playing']} order {move['orderIndex']+1}/30",
         15, MUTED, True, True, anchor="ra")

def shot_arena():
    img, d = canvas(); header(d, "Arena"); step = 20
    duel_controls(d, 176, step)
    bot_card(d, [22, 252, 422, 566], "A", step)
    order_card(d, [438, 252, 842, 566], step)
    bot_card(d, [858, 252, 1258, 566], "B", step)
    timeline(d, step, 584)
    text(d, (640, 688), "Lowest valid bid wins · winner earns bid − cost · equal bids go to Seat A · "
         "same seed + same bots = same log, every time", 15, FAINT, anchor="ma")
    text(d, (640, 716), f"Seed {DUEL['seed']}  ·  log hash {DUEL['hash']}", 15, MUTED, True, True, anchor="ma")
    return img

def shot_replay():
    img, d = canvas(); header(d, "Replay"); step = 44
    rr(d, [22, 176, 1258, 282], 16, DARK, (138,90,18), 2)
    text(d, (44, 188), "REPLAY SEED", 13, FAINT, True)
    text(d, (44, 206), DUEL["seed"], 48, TEXT, True, True)
    text(d, (470, 188), "DUEL-LOG HASH", 13, FAINT, True)
    text(d, (470, 206), DUEL["hash"], 48, AMBER, True, True)
    wrapped(d, (1010, 192), "Same seed + same bots always rebuilds this exact log. "
            "Step through every order and see why it was won or lost.", 14, 228)
    duel_controls(d, 294, step, replay=True)
    bot_card(d, [22, 368, 422, 640], "A", step, compact=True)
    order_card(d, [438, 368, 842, 640], step, compact=True)
    bot_card(d, [858, 368, 1258, 640], "B", step, compact=True)
    timeline(d, step, 656)
    return img

def table_header(d, cols, y):
    for x, label, align in cols:
        text(d, (x, y), label, 12, FAINT, True, anchor="ra" if align == "r" else "la")
    d.line([22, y+24, 1258, y+24], fill=LINE, width=2)

def shot_leaderboard():
    img, d = canvas(); header(d, "Leaderboard")
    text(d, (22, 178), "Leaderboard — round-robin", 30, TEXT, True)
    text(d, (22, 216), f"{BOARD['duelCount']} duels · every pair in both seat orders · 4 seeds per pairing · league 3/1", 16, MUTED)
    x = select_box(d, 880, 172, "Base seed", DUEL["seed"], 170)
    pill_button(d, x, 192, "Run round-robin", AMBER, (36,21,0))
    cols = [(36,"RANK","l"),(120,"BOT","l"),(430,"PLAYED","r"),(520,"W","r"),(590,"D","r"),(660,"L","r"),
            (780,"LEAGUE PTS","r"),(920,"AVG SCORE","r"),(1050,"AVG MARGIN","r"),(1230,"ORDERS WON","r")]
    table_header(d, cols, 252)
    y = 288
    for row in BOARD["table"]:
        if row["rank"] == 1: rr(d, [22, y-6, 1258, y+52], 10, (255,176,46,26))
        text(d, (44, y), row["rank"], 22, TEXT, True, True)
        text(d, (120, y), row["name"], 20, TEXT, True)
        text(d, (120, y+27), row["tagline"], 13, MUTED)
        vals = [(430,row["played"]),(520,row["wins"]),(590,row["draws"]),(660,row["losses"])]
        for vx, v in vals: text(d, (vx, y+4), v, 18, TEXT, False, True, anchor="ra")
        text(d, (780, y), row["leaguePoints"], 24, AMBER, True, True, anchor="ra")
        text(d, (920, y+4), f"{row['averageScore']:.1f}", 18, TEXT, False, True, anchor="ra")
        margin = row["averageMargin"]
        text(d, (1050, y+4), f"{margin:+.1f}", 18, GREEN if margin >= 0 else RED, True, True, anchor="ra")
        text(d, (1230, y+4), row["ordersWon"], 18, TEXT, False, True, anchor="ra")
        y += 62
        d.line([22, y-8, 1258, y-8], fill=(44,58,110,140))
    rr(d, [22, 680, 1258, 762], 14, PANEL, LINE)
    text(d, (42, 694), "DEVELOPER", 12, TEAL, True)
    text(d, (42, 714), "bid(visibleState) → integer bid or null to pass", 19, TEXT, True, True)
    text(d, (42, 740), "visibleState: size · ceiling · cost · capacityLeft · ordersLeft · seat · playing · seeded random", 14, MUTED)
    x = pill_button(d, 930, 704, "Export log JSON", TEAL, (4,36,29))
    pill_button(d, x, 704, "Import log JSON")
    return img

def shot_versions():
    img, d = canvas(); header(d, "Versions")
    text(d, (22, 178), "Version comparison — identical tasks", 30, TEXT, True)
    text(d, (22, 216), "Same three opponents, same seeds — every difference is the version change.", 16, MUTED)
    x = select_box(d, 760, 172, "Version X", CMP["versionXName"], 170)
    x = select_box(d, x, 172, "Version Y", CMP["versionYName"], 170)
    # vs cards
    for i, (name, total, wins, accent) in enumerate([
            (CMP["versionXName"], CMP["totalX"], CMP["winsX"], AMBER),
            (CMP["versionYName"], CMP["totalY"], CMP["winsY"], TEAL)]):
        bx = 22 + i*760
        rr(d, [bx, 252, bx+500, 392], 16, PANEL, accent, 2)
        text(d, (bx+250, 264), name, 28, TEXT, True, anchor="ma")
        text(d, (bx+250, 298), total, 54, accent, True, True, anchor="ma")
        text(d, (bx+250, 360), f"total points · {wins} duel wins of {CMP['duelCount']}", 15, MUTED, anchor="ma")
    text(d, (640, 282), "Δ", 30, MUTED, True, anchor="ma")
    text(d, (640, 316), f"{CMP['difference']:+d}", 42, GREEN if CMP["difference"] >= 0 else RED, True, True, anchor="ma")
    text(d, (640, 366), "Y − X", 14, MUTED, True, anchor="ma")
    # per-opponent table (left)
    text(d, (22, 412), "Same opponents, same seeds (8 each)", 17, TEXT, True)
    cols = [(22,"OPPONENT","l"),(250,"X","r"),(330,"Y","r"),(430,"DIFF","r")]
    for cx, label, align in cols:
        text(d, (cx, 440), label, 12, FAINT, True, anchor="ra" if align == "r" else "la")
    d.line([22, 462, 440, 462], fill=LINE, width=2)
    y = 472
    for row in CMP["perOpponent"]:
        text(d, (22, y), row["opponentName"], 17, TEXT, True)
        text(d, (250, y), row["scoreX"], 17, TEXT, False, True, anchor="ra")
        text(d, (330, y), row["scoreY"], 17, TEXT, False, True, anchor="ra")
        text(d, (430, y), f"{row['difference']:+d}", 17, GREEN if row["difference"] >= 0 else RED, True, True, anchor="ra")
        y += 36
    wrapped(d, (22, y+8), f"{state['changedTotal']} orders changed bid, outcome or profit across "
            f"{CMP['duelCount']} duels per version. Biggest profit swings →", 15, 410)
    pill_button(d, 22, y+66, "Developer: bot interface + log JSON", TEAL, (4,36,29))
    # changed orders (right)
    text(d, (480, 412), "Orders where the result changed (top profit swings)", 17, TEXT, True)
    cols = [(480,"OPPONENT / SEED","l"),(745,"ORDER","l"),(875,"SIZE/CEIL","r"),
            (985,"BID X→Y","r"),(1110,"PROFIT X→Y","r"),(1240,"Δ","r")]
    for cx, label, align in cols:
        text(d, (cx, 440), label, 12, FAINT, True, anchor="ra" if align == "r" else "la")
    d.line([480, 462, 1258, 462], fill=LINE, width=2)
    y = 472
    for row in CMP["changedOrders"]:
        text(d, (480, y), row["opponentName"], 15, TEXT, True)
        text(d, (480, y+19), row["seed"], 11, FAINT, False, True)
        text(d, (745, y+4), f"P{row['playing']} #{row['orderIndex']+1}", 15, MUTED, False, True)
        text(d, (875, y+4), f"{row['size']}u / {row['ceiling']}", 15, TEXT, False, True, anchor="ra")
        bx = "pass" if row["bidX"] is None else row["bidX"]
        by = "pass" if row["bidY"] is None else row["bidY"]
        text(d, (985, y+4), f"{bx} → {by}", 15, TEXT, False, True, anchor="ra")
        text(d, (1110, y+4), f"{row['profitX']} → {row['profitY']}", 15, TEXT, False, True, anchor="ra")
        diff = row["profitDifference"]
        text(d, (1240, y+4), f"{diff:+d}", 16, GREEN if diff > 0 else RED if diff < 0 else MUTED, True, True, anchor="ra")
        y += 40
    return img

SHOTS = [("1-arena.png", shot_arena), ("2-replay.png", shot_replay),
         ("3-leaderboard.png", shot_leaderboard), ("4-versions.png", shot_versions)]
if __name__ == "__main__":
    out = ROOT / "screenshots"; out.mkdir(exist_ok=True)
    for name, fn in SHOTS:
        img = fn(); img.save(out / name, optimize=True)
        print(name, img.size, (out / name).stat().st_size, "bytes")
