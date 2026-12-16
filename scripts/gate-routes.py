#!/usr/bin/env python3
"""Route registry audit (Round 2 / D24) — a real CI gate.

Replaces the old gate-routes.py codemod (it rewrote router.tsx and exited 1
in normal steady state — a codemod, not a gate). This checker statically
audits apps/web/src/router.tsx:

  1. registry  — resolves every literal route to its absolute path; no
                 absolute path may be registered twice.
  2. required  — release-critical routes must be present.
  3. prod-404  — NotFoundDebug must gate its diagnostics behind
                 import.meta.env.DEV (no internal route inventory in prod).
  4. dev-only  — prototype/dev surfaces must register inside a devOnly([ ])
                 span so production never exposes them (window-based check,
                 robust to prettier line wrapping).

Parser notes: a lone '{' line only opens a route object when a path literal
follows within 3 lines at greater indent — JSX comment/expression containers
({/* ... */}, {cond && (...)} ) never qualify. Multi-line and single-line
route objects both resolve correctly; nested relatives (e.g. crm's
'guests/:id') resolve against their true parent.

Exits 0 only when all checks pass. --selftest runs the audit against an
embedded violating fixture and requires every planted violation to be
detected (regression case for the gate itself).
"""
import re
import sys

ROUTER = "apps/web/src/router.tsx"

# Distinctive dev-only surfaces (relative literals as they appear in the
# router; generic names like 'analytics'/'templates' are intentionally not
# gated here to avoid false positives on unrelated routes).
DEV_PATHS = ["dev-vrt", "automation-list"]

REQUIRED = [
    "/guest-portal",
    "/guest-portal/auth/login",
    "/guest-portal/check-in",
    "/guest-portal/check-out",
    "/guest-portal/billing",
    "/app",
    "/admin/onboarding",
]


def absolute_registry(content: str):
    lines = content.split("\n")
    n = len(lines)
    paths = []
    stack = []  # entries: [indent, abs_path or None]
    for i, line in enumerate(lines):
        lineno = i + 1
        stripped = line.strip()
        m_close = re.match(r"^(\s*)\},\s*$", line)
        if m_close:
            ind = len(m_close.group(1))
            while stack and stack[-1][0] >= ind:
                stack.pop()
            continue
        if stripped == "{":
            # route object opener ONLY if a deeper path literal follows soon
            ind = len(line) - len(line.lstrip())
            is_route = any(
                re.search(r"path: '", lines[j])
                and (len(lines[j]) - len(lines[j].lstrip())) > ind
                for j in range(i + 1, min(i + 4, n))
            )
            if is_route:
                stack.append([ind, None])
            continue
        m_path = re.search(r"path: '([^']+)'", line)
        if m_path:
            p = m_path.group(1)
            parent = next((e[1] for e in reversed(stack) if e[1]), "")
            abs_p = p if p.startswith("/") else ((parent.rstrip("/") + "/" + p) if parent else "/" + p)
            paths.append((abs_p, lineno))
            m_open = re.match(r"^(\s*)\{", line)
            inline = stripped.endswith("},")
            cur = len(line) - len(line.lstrip())
            if stack and stack[-1][1] is None and stack[-1][0] < cur:
                stack[-1][1] = abs_p
            elif m_open and not inline:
                stack.append([cur, abs_p])
    return paths


def audit(content: str):
    problems = []
    reg = absolute_registry(content)
    seen = {}
    for abs_p, lineno in reg:
        if abs_p in seen:
            problems.append(f"DUPLICATE route '{abs_p}' (lines {seen[abs_p]} and {lineno})")
        else:
            seen[abs_p] = lineno
    for req in REQUIRED:
        if req not in seen:
            problems.append(f"MISSING required route '{req}'")
    if "function NotFoundDebug" in content:
        body = content.split("function NotFoundDebug", 1)[1].split("\n}\n", 1)[0]
        if "import.meta.env.DEV" not in body:
            problems.append("NotFoundDebug leaks internals: diagnostics not gated behind import.meta.env.DEV")
    for p in DEV_PATHS:
        needle = f"path: '{p}'"
        start = 0
        while True:
            idx = content.find(needle, start)
            if idx == -1:
                break
            window = content[max(0, idx - 300):idx]
            if "devOnly([" not in window:
                problems.append(f"DEV route '{p}' registered without devOnly() gating")
            start = idx + 1
    return problems


SELFTEST_FIXTURE = """
  { path: '/app', children: [
    { path: 'onboarding', element: <X /> },
    { path: 'onboarding', element: <X /> },
    { path: 'dev-vrt', element: <X /> },
  ] },
  { path: '*', element: <NotFoundDebug /> },
];
function NotFoundDebug() {
  const { pathname } = useLocation();
  return <div>{pathname}</div>;
}
"""


def main():
    if "--selftest" in sys.argv:
        probs = audit(SELFTEST_FIXTURE)
        for p in probs:
            print(" -", p)
        ok = (
            any("DUPLICATE" in p for p in probs)
            and any("MISSING" in p for p in probs)
            and any("NotFoundDebug" in p for p in probs)
            and any("dev-vrt" in p for p in probs)
        )
        if not ok:
            print("SELFTEST FAILED: planted violations not all detected")
            return 1
        print(f"SELFTEST PASS: all {len(probs)} planted violations detected")
        return 0
    content = open(ROUTER).read()
    problems = audit(content)
    if problems:
        print(f"ROUTE GATE FAILED ({len(problems)} problems):")
        for p in problems:
            print(" -", p)
        return 1
    print(f"ROUTE GATE PASS: {len(absolute_registry(content))} literal routes, no duplicates, all required present")
    return 0


if __name__ == "__main__":
    sys.exit(main())
