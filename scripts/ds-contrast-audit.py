#!/usr/bin/env python3
"""scripts/ds-contrast-audit.py — DS token-matrix WCAG audit (DS-02 / A2 §2.1, §2.2).
Reads apps/web/design-tokens/tokens.json and checks every pair the system uses:
  text       >= 4.5:1  (AA normal text)
  solid      >= 4.5:1  (foreground on its own badge/button colour)
  soft chip  >= 4.5:1  (soft-fg on a 12% soft ground over surface, and on surface)
  non-text   >= 3.0:1  (control borders --input, chart series on --surface)
"""
import io, json, sys

def hex_rgb(h):
    h = h.lstrip('#')
    return tuple(int(h[i:i+2], 16) / 255 for i in (0, 2, 4))

def lin(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4

def lum(h):
    r, g, b = (lin(x) for x in hex_rgb(h))
    return 0.2126 * r + 0.7152 * g + 0.0722 * b

def ratio(a, b):
    la, lb = lum(a), lum(b)
    lo, hi = min(la, lb), max(la, lb)
    return (hi + 0.05) / (lo + 0.05)

def tint(bg, fg, pct):
    r1, g1, b1 = hex_rgb(bg)
    r2, g2, b2 = hex_rgb(fg)
    return '#%02x%02x%02x' % tuple(round(((1 - pct) * c1 + pct * c2) * 255) for c1, c2 in ((r1, r2), (g1, g2), (b1, b2)))

tokens = json.load(io.open('apps/web/design-tokens/tokens.json', encoding='utf-8'))
flat = {}
def walk(node, path):
    if isinstance(node, dict):
        if '$value' in node:
            flat['.'.join(path)] = node['$value']
        else:
            for k, v in node.items():
                walk(v, path + [k])
walk(tokens, [])

SURFACES = ['background', 'surface', 'surface-elevated', 'muted', 'accent', 'card', 'popover']
TEXT_FGS = ['foreground', 'text-primary', 'text-secondary', 'text-muted', 'muted-foreground']
SOLID = [  # foreground-on-own-colour badge/button pairs (>= 4.5)
    ('primary-foreground', 'primary'), ('secondary-foreground', 'secondary'),
    ('accent-foreground', 'accent'), ('success-foreground', 'success'),
    ('info-foreground', 'info'), ('warning-foreground', 'warning'),
    ('danger-foreground', 'danger'), ('neutral-foreground', 'neutral'),
]
SOFT = [  # soft-fg on its 12% soft ground over surface (>= 4.5, and on surface)
    ('success-soft-fg', 'success'), ('warning-soft-fg', 'warning'),
    ('danger-soft-fg', 'danger'), ('info-soft-fg', 'info'),
    ('accent-soft-fg', 'accent'), ('neutral-soft-fg', 'neutral'),
]
NONTEXT = [  # (foreground, background, label) >= 3.0 per WCAG 1.4.11 / A2 §2.2 charts
    ('input', 'surface', 'control border'),
]
CHARTS = ['chart-1', 'chart-2', 'chart-3', 'chart-4', 'chart-5', 'chart-6']

fails = []
lines = []
for theme in ('light', 'dark'):
    t = lambda k: flat.get(f'{theme}.{k}', '#000000')
    for fg in TEXT_FGS:
        for bg in SURFACES:
            r = ratio(t(fg), t(bg))
            ok = r >= 4.5
            if not ok:
                fails.append((theme, fg, bg, r))
            lines.append(f"{'PASS' if ok else 'FAIL'} {theme} {fg} on {bg} = {r:.2f}:1")
    for fg, bg in SOLID:
        r = ratio(t(fg), t(bg))
        ok = r >= 4.5
        if not ok:
            fails.append((theme, fg, bg, r))
        lines.append(f"{'PASS' if ok else 'FAIL'} {theme} {fg} on {bg} = {r:.2f}:1")
    for fg, base in SOFT:
        chip_bg = tint(t('surface'), t(base), 0.12)
        r = ratio(t(fg), chip_bg)
        r2 = ratio(t(fg), t('surface'))
        ok = r >= 4.5 and r2 >= 4.5
        if not ok:
            fails.append((theme, fg, base + '-soft', r))
        lines.append(f"{'PASS' if ok else 'FAIL'} {theme} {fg} on {base}/12-soft = {r:.2f}:1 (on surface {r2:.2f}:1)")
    for fg, bg, label in NONTEXT:
        r = ratio(t(fg), t(bg))
        ok = r >= 3.0
        if not ok:
            fails.append((theme, fg, bg, r))
        lines.append(f"{'PASS' if ok else 'FAIL'} {theme} {fg} on {bg} [{label}] = {r:.2f}:1")
    for ch in CHARTS:
        r = ratio(t(ch), t('surface'))
        ok = r >= 3.0
        if not ok:
            fails.append((theme, ch, 'surface', r))
        lines.append(f"{'PASS' if ok else 'FAIL'} {theme} {ch} on surface [chart] = {r:.2f}:1")

print('\n'.join(lines))
print(f"\n{len(lines) - len(fails)}/{len(lines)} pairs pass")
if fails:
    print("FAILING:")
    for f in fails:
        print('  ', f[0], f[1], 'on', f[2], f'{f[3]:.2f}:1')
sys.exit(1 if fails else 0)
