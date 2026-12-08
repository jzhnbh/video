#!/usr/bin/env python3
"""
make_steps.py — 按走廊背影的步态生成“哒哒”脚步声（无 BGM）
与 index.html 使用同一套一拍二/三时间表，落脚时刻严格对齐换画时刻。
用法: python make_steps.py steps.wav --duration 16 --fps 30
"""
import argparse
import wave

import numpy as np

SR = 44100
SEED = 20261205
TOTAL_SRC = 480          # index.html 中 FPS*DUR = 30*16
CYC = 19.0               # index.html 中 phi = (q*19)%1
M32 = 0xFFFFFFFF


def imul(x, y):
    return (x * y) & M32


def build_schedule(total):
    """复刻 index.html 的 LCG，返回每张画的起始帧号。"""
    a = SEED
    starts = []
    f = 0
    while f < total:
        a = (a + 0x6D2B79F5) & M32
        t = imul(a ^ (a >> 15), 1 | a)
        t0 = t
        t = (t + imul(t ^ (t >> 7), 61 | t)) & M32
        t = (t ^ t0) & M32
        r = ((t ^ (t >> 14)) & M32) / 4294967296.0
        hold = 2 if r < 0.55 else 3
        if f + hold > total:
            hold = total - f
        starts.append(f)
        f += hold
    return starts


def step_times(total, fps, duration):
    """落脚时刻：半周期计数 K = t/duration*CYC*2 每增加 1 即一只脚落地。"""
    starts = build_schedule(total)
    out = []
    prev_k = None
    for f in starts:
        t = f / fps
        k = int(np.floor(t / duration * CYC * 2 + 1e-9))
        if prev_k is None or k > prev_k:
            out.append((t, True))          # True = 右脚（相位 0.5 侧），仅用于音色交替
        prev_k = k
    # 按奇偶分配左右脚：K 为偶数时是左脚落地
    res = []
    for i, (t, _) in enumerate(out):
        k = int(np.floor(t / duration * CYC * 2 + 1e-9))
        res.append((t, k % 2))
    return res


def step_sound(rng, side):
    """合成一次鞋跟落地的“哒”：宽带瞬态 + 木地板共鸣 + 低频落地感。"""
    n = int(0.22 * SR)
    t = np.arange(n) / SR
    noise = rng.uniform(-1, 1, n)

    # 高频瞬态（去低频，留下“哒”的脆感）
    hp = noise - np.convolve(noise, np.ones(10) / 10, "same")
    heel = hp * np.exp(-t * 85)

    # 木地板共鸣：带衰减的正弦核与噪声卷积
    tk = np.arange(int(0.06 * SR)) / SR
    fc = 780.0 if side == 0 else 920.0
    ker = np.sin(2 * np.pi * fc * tk) * np.exp(-tk * 52)
    body = np.convolve(noise, ker, "same")
    body /= (np.abs(body).max() + 1e-9)
    body *= np.exp(-t * 42)

    # 低频落地
    th = np.sin(2 * np.pi * (118 + 12 * side) * t) * np.exp(-t * 34)

    sig = heel * 0.60 + body * 0.55 + th * 0.50
    sig *= 1.0 - 0.10 * side          # 左右脚略有轻重
    sig *= 1.0 + 0.06 * rng.uniform(-1, 1)
    sig /= (np.abs(sig).max() + 1e-9)
    return sig


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("out")
    ap.add_argument("--duration", type=float, default=16.0)
    ap.add_argument("--fps", type=int, default=30)
    ap.add_argument("--dump", action="store_true")
    args = ap.parse_args()

    total = int(round(args.fps * args.duration))
    steps = step_times(total, args.fps, args.duration)
    if args.dump:
        print("份数:", len(steps))
        print("时刻:", [round(t, 3) for t, s in steps])
        return

    rng = np.random.default_rng(20261205)
    n_total = int(args.duration * SR)
    L = np.zeros(n_total)
    R = np.zeros(n_total)

    for t0, side in steps:
        sig = step_sound(rng, side)
        i0 = int(round(t0 * SR))
        m = min(len(sig), n_total - i0)
        if m <= 0:
            continue
        pan = -0.16 if side == 0 else 0.16
        L[i0:i0 + m] += sig[:m] * (1 - pan) * 0.5
        R[i0:i0 + m] += sig[:m] * (1 + pan) * 0.5

    # 走廊的短混响：两拍轻微反射
    def slap(x, ms, g):
        d = int(ms * SR / 1000)
        y = x.copy()
        y[d:] += x[:-d] * g
        return y

    L = slap(L, 78, 0.12)
    R = slap(R, 104, 0.10)
    L = slap(L, 156, 0.05)
    R = slap(R, 190, 0.045)

    # 峰值 -4 dB
    peak = max(np.abs(L).max(), np.abs(R).max()) + 1e-9
    L = L / peak * 0.63
    R = R / peak * 0.63

    pcm = (np.stack([L, R], axis=1) * 32767).astype("<i2")
    with wave.open(args.out, "wb") as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(pcm.tobytes())
    print(f"脚步声完成: {args.out}  {len(steps)} 步 / {args.duration}s")


if __name__ == "__main__":
    main()
