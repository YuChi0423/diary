import vm from 'node:vm';
import fs from 'node:fs';

export const flush = async (turns = 20) => {
  for (let i = 0; i < turns; i++) await new Promise(resolve => setTimeout(resolve, 0));
};

class Element {
  constructor(tag = 'div') {
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.value = '';
    this.textContent = '';
    this.hidden = false;
    this.disabled = false;
    this.checked = false;
    this.listeners = {};
    this.attributes = {};
    this.style = {};
    this.dataset = {};
  }
  append(...nodes) {
    for (const node of nodes) { node.parentNode = this; this.children.push(node); }
  }
  appendChild(node) { this.append(node); return node; }
  replaceChildren(...nodes) { this.children = []; this.append(...nodes); }
  remove() { this.parentNode.children.splice(this.parentNode.children.indexOf(this), 1); }
  setAttribute(name, value) { this.attributes[name] = value; }
  getAttribute(name) { return this.attributes[name]; }
  addEventListener(name, callback) { (this.listeners[name] ??= []).push(callback); }
  dispatchEvent(event) {
    event.target ??= this;
    for (const callback of this.listeners[event.type] ?? []) callback(event);
    this['on' + event.type]?.(event);
    if (event.bubbles !== false) this.parentNode?.dispatchEvent(event);
    return true;
  }
  focus() { this.focused = true; }
  closest(selector) {
    if (selector.startsWith('.') && this.className?.split(' ').includes(selector.slice(1))) return this;
    return this.parentNode?.closest(selector) ?? null;
  }
  querySelectorAll(selector) {
    const nodes = this.children.flatMap(node => [node, ...node.querySelectorAll(selector)]);
    return nodes.filter(node => selector.startsWith('.') ? node.className === selector.slice(1)
      : selector.includes('checkbox') ? node.type === 'checkbox'
      : node.tagName.toLowerCase() === selector);
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; }
}

export function createIDB() {
  const stores = new Map();
  const control = {failOpen: false, failWrite: false, writeDelay: 0};
  const database = {
    objectStoreNames: {contains: name => stores.has(name)},
    createObjectStore(name) { stores.set(name, new Map()); },
    close() {},
    transaction(name, mode) {
      const transaction = {error: null};
      let pending = 0;
      let generation = 0;
      const complete = () => {
        const token = ++generation;
        setTimeout(() => {
          if (pending === 0 && token === generation && !transaction.error) transaction.oncomplete?.();
        }, mode === 'readwrite' ? control.writeDelay : 0);
      };
      const request = operation => {
        pending++;
        const result = {};
        setTimeout(() => {
          try {
            if (mode === 'readwrite' && control.failWrite) throw new Error('Mock quota exceeded');
            result.result = structuredClone(operation());
            result.onsuccess?.({target: result});
          } catch (error) {
            result.error = transaction.error = error;
            result.onerror?.({target: result});
            transaction.onerror?.({target: transaction});
            transaction.onabort?.({target: transaction});
          } finally { pending--; complete(); }
        }, 0);
        return result;
      };
      const store = stores.get(name);
      transaction.objectStore = () => ({
        get: id => request(() => store.get(id)),
        getAll: () => request(() => [...store.values()]),
        put: value => request(() => { store.set(value.id, structuredClone(value)); return value.id; }),
        delete: id => request(() => store.delete(id)),
      });
      transaction.abort = () => { transaction.error = new Error('Aborted'); transaction.onabort?.(); };
      complete();
      return transaction;
    },
  };
  return {
    control, stores,
    open() {
      const request = {};
      setTimeout(() => {
        if (control.failOpen) {
          request.error = new Error('Mock IndexedDB denied'); request.onerror?.(); return;
        }
        request.result = database;
        if (!stores.has('drafts')) request.onupgradeneeded?.({target: request});
        request.onsuccess?.({target: request});
      }, 0);
      return request;
    },
  };
}

export function createPage({idb = createIDB(), cloud = {}, user = 'account-a', hooks = {}} = {}) {
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const script = [...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)].at(-1)[1]
    .replace(/const SUPABASE_URL = '[^']*';/, "const SUPABASE_URL = 'https://test-project.invalid';")
    .replace(/const SUPABASE_ANON_KEY = '[^']*';/, "const SUPABASE_ANON_KEY = 'FAKE_TEST_KEY';");
  const elements = {};
  for (const match of html.matchAll(/<([\w-]+)[^>]*\bid="([^"]+)"[^>]*>/g)) {
    const element = elements[match[2]] = new Element(match[1]);
    element.id = match[2];
    element.hidden = /\bhidden\b/.test(match[0]);
  }
  for (const id of ['feeling', 'control', 'progress', 'feeling-mode', 'tasks', 'add-task']) {
    elements[id].parentNode = elements.journal;
  }
  const listeners = {};
  const document = {
    getElementById: id => elements[id],
    createElement: tag => new Element(tag),
    addEventListener(name, callback) { (listeners[name] ??= []).push(callback); },
    visibilityState: 'visible',
  };
  const calls = [];
  let authCallback;
  let signedIn = user;
  const session = id => id ? {user: {id, email: id + '@example.invalid'}} : null;
  const sb = {
    auth: {
      onAuthStateChange(callback) { authCallback = callback; },
      getSession: async () => ({data: {session: session(signedIn)}}),
      signOut: async () => { signedIn = null; authCallback?.('SIGNED_OUT', null); return {}; },
      signInWithPassword: async () => ({error: null}),
    },
    from() {
      let kind, payload;
      const filters = {};
      const query = {
        select() { kind = 'select'; return query; },
        order() { return query; },
        eq(key, value) { filters[key] = value; return query; },
        upsert(value) { kind = 'upsert'; payload = structuredClone(value); return query; },
        delete() { kind = 'delete'; return query; },
        then(resolve, reject) {
          const call = {kind, payload, filters: {...filters}, user: signedIn};
          calls.push(call);
          const execute = async () => {
            const overridden = await hooks[kind]?.(call);
            if (overridden) return overridden;
            const account = payload?.user_id ?? filters.user_id ?? signedIn;
            const entries = cloud[account] ??= {};
            if (kind === 'select') return {data: Object.entries(entries).map(([entry_date, row]) => ({entry_date, ...structuredClone(row)})), error: null};
            if (kind === 'upsert') entries[payload.entry_date] = {entry_data: structuredClone(payload.entry_data), updated_at: payload.updated_at};
            if (kind === 'delete') delete entries[filters.entry_date];
            return {error: null};
          };
          return execute().then(resolve, reject);
        },
      };
      return query;
    },
  };
  const context = vm.createContext({
    console, document, indexedDB: idb, setTimeout, clearTimeout, structuredClone,
    Intl, Date, JSON, Map, Set, Promise, URL, crypto: globalThis.crypto,
    location: {origin: 'https://diary-test.invalid'},
    confirm: () => true,
    addEventListener(name, callback) { (listeners[name] ??= []).push(callback); },
    __DIARY_TEST__: true,
    BroadcastChannel: class { postMessage() {} close() {} },
    supabase: {createClient: () => sb},
  });
  context.window = context;
  vm.runInContext(script, context);
  return {
    context, elements, calls, cloud, idb, hooks,
    eval: expression => vm.runInContext(expression, context),
    event(name) { for (const callback of listeners[name] ?? []) callback({type: name, preventDefault() {}}); },
    emitAuth(id, event = 'SIGNED_IN') { signedIn = id; authCallback?.(event, session(id)); },
    async auth(id, event = 'SIGNED_IN') { signedIn = id; authCallback?.(event, session(id)); await flush(); },
    async input(id, value, type = 'input') { elements[id].value = value; elements[id].dispatchEvent({type}); await flush(); },
    async submit() { return elements.journal.onsubmit({preventDefault() {}}); },
  };
}
