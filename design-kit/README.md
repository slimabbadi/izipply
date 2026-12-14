# izipply design kit

A parallel design kit built from the FleetOS reference shots. It is a proposal: nothing in the web app or the extension reads these files, and `src/ui/tokens.css`, `DESIGN.md` and every component stay as they are.

| File | What it holds |
| --- | --- |
| `tokens.css` | `--iz-*` custom properties: primitives, then semantic roles, with each role's contrast ratio in its comment |
| `components.css` | `.iz-*` components, styled from the semantic roles only |
| `specimen.html` | The Jobs screen and a job page built from the kit, every component state, the token sheet and the provenance table |
| `screenshots/` | The tracer shot (`tracer-1280.png`) and the finished specimen at 1280px (`specimen-1280.png`) |

## Open the specimen

The specimen loads Geist from `node_modules`, so install first and serve the repository root:

```sh
pnpm install
python3 -m http.server 8731 --bind 127.0.0.1
# open http://127.0.0.1:8731/design-kit/specimen.html
```

The repository has no preview build for specimens, so there is nothing to register.

## Where it departs from DESIGN.md

These choices come from the reference and apply only inside the kit. The provenance table in the specimen lists every one.

- Yellow `#fee346` replaces Signal Blue as the one accent (primary action, current week, unread dot, focus ring).
- Orange `#f49d3a` takes over "needs you" from amber.
- Status chips carry a 12% tint and a tinted edge around the dot and label, instead of a bare dot and label.
- Stats and counts use Geist with tabular numerals, not Geist Mono.
- The primary button has a soft yellow glow at rest.

Unchanged from DESIGN.md: dark only, status as dot plus text label, visible focus, 44px targets on coarse pointers, reduced motion turns transitions and the toast rise off, WCAG AA contrast.

## Check it

```sh
python ~/.claude/skills/image-to-design-v2/kit.py check design-kit/tokens.css design-kit/components.css design-kit/specimen.html
```

After any change to `tokens.css`, rerun `kit.py tokens design-kit/tokens.css design-kit/specimen.html`; the token sections of the specimen are generated.
