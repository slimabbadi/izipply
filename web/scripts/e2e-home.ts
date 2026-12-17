// Sets which optional Home widgets are on for an end-to-end test, starting from the default layout,
// or puts the default layout back. Run with DATABASE_URL set:
//   tsx scripts/e2e-home.ts gmail suggestions
//   tsx scripts/e2e-home.ts --reset
import { db } from '@/lib/db';
import { defaultHomeLayout, isHomeWidgetId } from '@/lib/home-layout';
import { resetHomeLayout, saveHomeLayout } from '@/lib/home';

if (process.argv[2] === '--reset') {
  await resetHomeLayout(db);
  process.exit(0);
}

const enabled = new Set(process.argv.slice(2));
const unknown = [...enabled].filter((id) => !isHomeWidgetId(id));
if (unknown.length > 0) {
  console.error(`Unknown Home widgets: ${unknown.join(', ')}`);
  process.exit(1);
}

const layout = defaultHomeLayout();
const result = await saveHomeLayout(db, {
  ...layout,
  widgets: layout.widgets.map((widget) => ({ ...widget, on: widget.on || enabled.has(widget.id) })),
});
if (!result.ok) {
  console.error(result.message);
  process.exit(1);
}
process.exit(0);
