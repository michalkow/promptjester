import type { SuiteDefinition, TestCallback, TestDefinition } from "./types";

interface MutableSuite {
  definition: SuiteDefinition;
  suites: MutableSuite[];
  tests: TestDefinition[];
}

interface RegistryState {
  currentFilePath: string;
  idCounter: number;
  rootSuites: MutableSuite[];
  rootTests: TestDefinition[];
  suiteStack: MutableSuite[];
}

const REGISTRY_KEY = Symbol.for("promptjester.registry");

function registryState(): RegistryState {
  const globalStore = globalThis as typeof globalThis & {
    [REGISTRY_KEY]?: RegistryState;
  };

  if (!globalStore[REGISTRY_KEY]) {
    globalStore[REGISTRY_KEY] = {
      currentFilePath: "<unknown>",
      idCounter: 0,
      rootSuites: [],
      rootTests: [],
      suiteStack: []
    };
  }

  return globalStore[REGISTRY_KEY];
}

function nextId(prefix: string): string {
  const state = registryState();
  state.idCounter += 1;
  return `${prefix}-${state.idCounter}`;
}

function createSuite(name: string): MutableSuite {
  const state = registryState();
  const suitePath = [...state.suiteStack.map((suite) => suite.definition.name), name];

  return {
    definition: {
      id: nextId("suite"),
      filePath: state.currentFilePath,
      name,
      suitePath
    },
    suites: [],
    tests: []
  };
}

function createTest(name: string, callback: TestCallback): TestDefinition {
  const state = registryState();

  return {
    id: nextId("test"),
    filePath: state.currentFilePath,
    name,
    suitePath: state.suiteStack.map((suite) => suite.definition.name),
    callback
  };
}

function visitSuites(suites: MutableSuite[], visitor: (suite: MutableSuite) => void): void {
  for (const suite of suites) {
    visitor(suite);
    visitSuites(suite.suites, visitor);
  }
}

export function resetRegistry(): void {
  const state = registryState();
  state.currentFilePath = "<unknown>";
  state.idCounter = 0;
  state.rootSuites.splice(0, state.rootSuites.length);
  state.rootTests.splice(0, state.rootTests.length);
  state.suiteStack.splice(0, state.suiteStack.length);
}

export function setRegistryFilePath(filePath: string): void {
  registryState().currentFilePath = filePath;
}

export function describe(name: string, callback: () => void): void {
  const state = registryState();
  const suite = createSuite(name);
  const parent = state.suiteStack.at(-1);

  if (parent) {
    parent.suites.push(suite);
  } else {
    state.rootSuites.push(suite);
  }

  state.suiteStack.push(suite);

  try {
    callback();
  } finally {
    state.suiteStack.pop();
  }
}

export function test(name: string, callback: TestCallback): void {
  const state = registryState();
  const testDefinition = createTest(name, callback);
  const parent = state.suiteStack.at(-1);

  if (parent) {
    parent.tests.push(testDefinition);
    return;
  }

  state.rootTests.push(testDefinition);
}

export function getRegisteredSuites(): SuiteDefinition[] {
  const state = registryState();
  const suites: SuiteDefinition[] = [];
  visitSuites(state.rootSuites, (suite) => {
    suites.push(suite.definition);
  });
  return suites;
}

export function getRegisteredTests(): TestDefinition[] {
  const state = registryState();
  const tests: TestDefinition[] = [...state.rootTests];
  visitSuites(state.rootSuites, (suite) => {
    tests.push(...suite.tests);
  });
  return tests;
}
