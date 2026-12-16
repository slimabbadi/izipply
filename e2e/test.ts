import { test as base, expect, type BrowserContext, type Locator, type Page } from '@playwright/test';

const HYDRATED = 'html[data-hydrated="true"]';

/** Locator methods that build another locator without talking to the page. */
const LOCATOR_BUILDERS = new Set([
  'locator', 'getByRole', 'getByText', 'getByLabel', 'getByPlaceholder', 'getByAltText', 'getByTitle', 'getByTestId',
  'filter', 'and', 'or', 'first', 'last', 'nth',
]);

/** Locator methods a lost click, fill or key press would turn into a 15 s timeout. */
const LOCATOR_ACTIONS = new Set([
  'click', 'dblclick', 'check', 'uncheck', 'setChecked', 'fill', 'clear', 'press', 'pressSequentially',
  'type', 'focus', 'blur', 'hover', 'selectOption', 'setInputFiles', 'tap', 'dragTo', 'dispatchEvent',
  'scrollIntoViewIfNeeded', 'selectText',
  // Layout reads: a measurement taken while the page is still streaming or its streamed page is
  // still hidden under loading.tsx sees elements that are not laid out yet.
  'evaluate', 'evaluateAll', 'evaluateHandle', 'boundingBox',
]);

const PAGE_BUILDERS = new Set([
  'locator', 'getByRole', 'getByText', 'getByLabel', 'getByPlaceholder', 'getByAltText', 'getByTitle', 'getByTestId',
  'frameLocator',
]);

const PAGE_ACTIONS = new Set([
  'click', 'dblclick', 'check', 'uncheck', 'fill', 'press', 'type', 'focus', 'hover', 'selectOption',
  'setInputFiles', 'tap', 'dragAndDrop', 'dispatchEvent',
  // Layout reads: the same reason as the locator reads above, for calls made on the page itself.
  'evaluate', 'evaluateAll', 'evaluateHandle', 'boundingBox',
]);

const INPUT_OBJECTS = new Set(['keyboard', 'mouse', 'touchscreen']);

/**
 * Waits for the app's own hydration mark before an action on a server page, so the action cannot land
 * while Next is still streaming the HTML or React is still hydrating. The mark is set by HydrationMark
 * in RootDocument once the document's effects have run. Extension and fixture pages have no mark.
 */
function wrapPage(raw: Page): Page {
  let hydrated = false;
  raw.on('framenavigated', (frame) => {
    if (frame === raw.mainFrame()) hydrated = false;
  });

  const ensure = async () => {
    if (hydrated) return;
    const server = process.env.E2E_SERVER;
    if (!server || !raw.url().startsWith(server)) {
      hydrated = true;
      return;
    }
    await raw.waitForSelector(HYDRATED, { state: 'attached' });
    hydrated = true;
  };

  const wrapLocator = (locator: Locator): Locator => new Proxy(locator, {
    get(target, prop) {
      if (typeof prop === 'string' && LOCATOR_ACTIONS.has(prop)) {
        return async (...args: unknown[]) => {
          await ensure();
          return (target as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>)[prop]!(...args);
        };
      }
      if (typeof prop === 'string' && LOCATOR_BUILDERS.has(prop)) {
        return (...args: unknown[]) => {
          const next = (target as unknown as Record<string, (...a: unknown[]) => Locator>)[prop]!(...args);
          return wrapLocator(next);
        };
      }
      const value = Reflect.get(target, prop, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });

  const wrapInput = <T extends object>(input: T): T => new Proxy(input, {
    get(target, prop) {
      const value = Reflect.get(target, prop, target);
      if (typeof value !== 'function') return value;
      return async (...args: unknown[]) => {
        await ensure();
        return value.apply(target, args);
      };
    },
  });

  let wrappedContext: BrowserContext | undefined;
  const wrapContext = (context: BrowserContext): BrowserContext => {
    if (wrappedContext) return wrappedContext;
    wrappedContext = new Proxy(context, {
      get(target, prop) {
        if (prop === 'newPage') {
          return async () => wrapPage(await target.newPage());
        }
        const value = Reflect.get(target, prop, target);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    return wrappedContext;
  };

  return new Proxy(raw, {
    get(target, prop) {
      if (typeof prop === 'string' && PAGE_BUILDERS.has(prop)) {
        return (...args: unknown[]) => {
          const next = (target as unknown as Record<string, (...a: unknown[]) => Locator>)[prop]!(...args);
          return wrapLocator(next);
        };
      }
      if (typeof prop === 'string' && PAGE_ACTIONS.has(prop)) {
        return async (...args: unknown[]) => {
          await ensure();
          return (target as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>)[prop]!(...args);
        };
      }
      if (typeof prop === 'string' && INPUT_OBJECTS.has(prop)) {
        return wrapInput(Reflect.get(target, prop, target) as object);
      }
      if (prop === 'context') {
        return () => wrapContext(target.context());
      }
      const value = Reflect.get(target, prop, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

/**
 * The shared e2e test. Every spec imports this instead of @playwright/test so no action can run against a
 * page that has not hydrated yet. A spec that imports base test directly fails tests/e2e-guards.test.ts.
 */
export const test = base.extend({
  page: async ({ page }, use) => {
    await use(wrapPage(page));
  },
});

export { expect };
