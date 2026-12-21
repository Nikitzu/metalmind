import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { buildFixtureFromData } from './build-fixture.mjs';

const sample = [
  {
    question_id: 'q1',
    question_type: 'knowledge-update',
    question: 'What color is the roof tent?',
    question_date: '2023/05/30 (Tue) 23:40',
    haystack_session_ids: ['s1', 's2'],
    haystack_dates: ['2023/05/26 (Fri) 19:13', '2023/06/02 (Fri) 08:01'],
    haystack_sessions: [
      [{ role: 'user', content: 'I bought a green tent.' }],
      [{ role: 'user', content: 'The tent is now blue.' }],
    ],
    answer_session_ids: ['s2'],
  },
];

describe('build-fixture session dates', () => {
  let dir;

  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  it('stamps created and updated from the session day and keeps question_date', async () => {
    dir = await mkdtemp(join(tmpdir(), 'lme-fixture-'));
    const notesDir = join(dir, 'notes');
    const questionsPath = join(dir, 'questions.json');

    await buildFixtureFromData(sample, { notesDir, questionsPath });

    const note = await readFile(join(notesDir, 'session-s1.md'), 'utf8');
    assert.match(note, /^---\ncreated: 2023-05-26\nupdated: 2023-05-26\n---\n/);
    assert.match(note, /Date: 2023\/05\/26 \(Fri\) 19:13/);

    const later = await readFile(join(notesDir, 'session-s2.md'), 'utf8');
    assert.match(later, /created: 2023-06-02/);
    assert.match(later, /updated: 2023-06-02/);

    const questions = JSON.parse(await readFile(questionsPath, 'utf8'));
    assert.equal(questions[0].question_date, '2023-05-30');
    assert.equal(questions[0].id, 'q1');
  });
});
