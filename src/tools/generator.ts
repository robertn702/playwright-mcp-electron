/**
 * Copyright (c) Microsoft Corporation.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import fs from 'fs';
import path from 'path';
import { z } from 'zod';
import { defineTool } from './tool.js';

/**
 * GeneratorJournal tracks the test plan and steps performed during
 * an agentic walkthrough. Each browser tool call with an `intent`
 * parameter is recorded so the AI can later emit a Playwright test.
 */
export class GeneratorJournal {
  private _plan: string;
  private _steps: { intent: string; code: string; snapshot?: string }[] = [];

  constructor(plan: string) {
    this._plan = plan;
  }

  logStep(intent: string, code: string, snapshot?: string) {
    this._steps.push({ intent, code, snapshot });
  }

  journal(): string {
    const result: string[] = [];
    result.push(`# Test Plan\n`);
    result.push(this._plan);
    result.push(`\n# Recorded Steps\n`);
    for (let i = 0; i < this._steps.length; i++) {
      const step = this._steps[i];
      result.push(`### Step ${i + 1}: ${step.intent}`);
      result.push('```ts');
      result.push(step.code);
      result.push('```');
      if (step.snapshot) {
        result.push('<details><summary>Snapshot</summary>\n');
        result.push(step.snapshot);
        result.push('\n</details>');
      }
      result.push('');
    }
    result.push(bestPracticesMarkdown);
    return result.join('\n');
  }
}

const setupPageSchema = z.object({
  plan: z.string().describe('The test plan with all the steps to perform. Include step descriptions and expected outcomes.'),
});

const setupPage = defineTool({
  capability: 'testing',

  schema: {
    name: 'generator_setup_page',
    title: 'Setup page for test generation',
    description: 'Initialize a test generation session with a plan. After calling this, perform steps one by one using browser tools (with the `intent` parameter), then call generator_read_log to get the recorded journal, and finally generator_write_test to save the test file.',
    inputSchema: setupPageSchema,
    type: 'readOnly',
  },

  handle: async (context, params) => {
    context.generatorJournal = new GeneratorJournal(params.plan);
    return {
      resultOverride: {
        content: [{
          type: 'text' as const,
          text: [
            '## Generator session started',
            '',
            'The test plan has been recorded. Now:',
            '1. Perform each step using browser tools (browser_click, browser_type, browser_snapshot, etc.)',
            '2. Add an `intent` parameter to each tool call describing the test step (e.g., "Click the Login button")',
            '3. When all steps are done, call `generator_read_log` to review the recorded journal',
            '4. Finally, call `generator_write_test` with the generated test code',
          ].join('\n'),
        }],
      },
      code: [],
      captureSnapshot: false,
      waitForNetwork: false,
    };
  },
});

const readLogSchema = z.object({});

const readLog = defineTool({
  capability: 'testing',

  schema: {
    name: 'generator_read_log',
    title: 'Read generator log',
    description: 'Retrieve the recorded test journal with all steps, code, and snapshots collected during the walkthrough. Use this to review before writing the test.',
    inputSchema: readLogSchema,
    type: 'readOnly',
  },

  handle: async (context) => {
    if (!context.generatorJournal)
      throw new Error('Please call "generator_setup_page" first to start a test generation session.');

    return {
      resultOverride: {
        content: [{
          type: 'text' as const,
          text: context.generatorJournal.journal(),
        }],
      },
      code: [],
      captureSnapshot: false,
      waitForNetwork: false,
    };
  },
});

const writeTestSchema = z.object({
  fileName: z.string().describe('The file path to write the test to, relative to the current working directory. For example: "tests/e2e/myTest.spec.ts"'),
  code: z.string().describe('The generated Playwright TypeScript test code'),
});

const writeTest = defineTool({
  capability: 'testing',

  schema: {
    name: 'generator_write_test',
    title: 'Write generated test',
    description: 'Write the AI-generated Playwright test code to a file. Call this after reviewing the journal from generator_read_log.',
    inputSchema: writeTestSchema,
    type: 'destructive',
  },

  handle: async (_context, params) => {
    const resolvedFile = path.resolve(process.cwd(), params.fileName);
    await fs.promises.mkdir(path.dirname(resolvedFile), { recursive: true });
    await fs.promises.writeFile(resolvedFile, params.code);

    return {
      resultOverride: {
        content: [{
          type: 'text' as const,
          text: `### Result\nTest written to ${params.fileName}`,
        }],
      },
      code: [],
      captureSnapshot: false,
      waitForNetwork: false,
    };
  },
});

const bestPracticesMarkdown = `
# Best practices for generated tests
- Use clear, descriptive assertions to validate the expected behavior
- Use reliable locators from the recorded snapshots (prefer getByRole, getByTestId, getByText)
- Use local variables for locators that are used multiple times
- Use Playwright waiting assertions (expect(locator).toBeVisible(), etc.)
- NEVER use page.waitForTimeout() — use proper waiting assertions instead
- NEVER use page.waitForLoadState() — use locator assertions
- NEVER use page.evaluate() for assertions — use Playwright assertions
- Include descriptive test.describe() and test() names
- Add comments for non-obvious steps
`;

export default [
  setupPage,
  readLog,
  writeTest,
];
