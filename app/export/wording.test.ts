// The Export screen's text: the lead never claims a connection, the step lines follow the flow, and the
// table says for each path what it becomes, then what happened to it, in the writer's own words.
import { describe, expect, it } from 'vitest';
import { createPackWriter } from '../../src/pack/write';
import { fakeFolder, text } from '../../src/pack/write-testing';
import type { ExportFile, Group } from './files';
import { ExportFlow } from './flow';
import { checkSummary, flowLine, groupLine, leadText, rowsOf } from './wording';

const file = (path: string, body: string): ExportFile => ({ group: 'ores', path, entry: 'e', bytes: text(body) });
const group = (part: Partial<Group>): Group => ({ id: 'ores', title: 'Minerais', files: [], problem: null, empty: 'Rien.', download: null, ...part });

describe('lead and step 1', () => {
  it('the lead counts the files and always says that nothing is sent', () => {
    expect(leadText(0)).toBe('Aucun fichier à sortir pour l’instant. Le Studio sort des fichiers et rien d’autre : aucun envoi, aucune connexion à un serveur.');
    expect(leadText(1)).toMatch(/^1 fichier prêt à sortir\. .*aucune connexion à un serveur\.$/);
    expect(leadText(4)).toMatch(/^4 fichiers prêts à sortir\. /);
  });

  it('a group line is its problem, its emptiness, or its count', () => {
    expect(groupLine(group({ problem: 'Non.' }))).toEqual({ tone: 'error', text: 'Non.' });
    expect(groupLine(group({}))).toEqual({ tone: null, text: 'Rien.' });
    expect(groupLine(group({ files: [file('a', 'a'), file('b', 'b')] }))).toEqual({ tone: 'ok', text: '2 fichiers conformes.' });
    // Files offered with one held back: both are said, in amber.
    expect(groupLine(group({ files: [file('a', 'a')], problem: 'Un fichier reste.' }))).toEqual({ tone: 'warn', text: '1 fichier conforme. Un fichier reste.' });
    expect(checkSummary([group({ problem: 'x' }), group({})], 3, 1)).toBe('3 fichiers conformes, 2 refus.');
    expect(checkSummary([], 1, 0)).toBe('1 fichier conforme, 0 refus.');
  });
});

describe('step 2 and the table along the flow', () => {
  it('before, during and after a comparison and a write', async () => {
    const f = fakeFolder({ 'a.txt': 'old', 'same.txt': 'same', 'dir.txt/x': 'd' });
    f.hooks.failMidway = (p) => p === 'b.txt';
    const files = [file('a.txt', 'new'), file('same.txt', 'same'), file('b.txt', 'bb'), file('dir.txt', 'x')];
    const flow = new ExportFlow();

    expect(flowLine(flow.getState(), 4)).toEqual({ tone: null, text: 'En attente : 4 fichiers à comparer avec le dossier avant d’écrire.' });
    expect(flowLine(flow.getState(), 0).text).toBe('Rien à écrire.');
    expect(rowsOf(flow.getState(), files).map((r) => [r.path, r.change, r.verdict])).toEqual(files.map((x) => [x.path, 'À comparer avec le dossier', 'Conforme']));

    await flow.prepare(createPackWriter(f.source, f.target), 'Pack', files);
    expect(flowLine(flow.getState(), 4)).toEqual({ tone: 'warn', text: 'Prêt à écrire dans « Pack » : 1 fichier créé, 1 fichier remplacé, 1 identique, 1 illisible.' });
    expect(rowsOf(flow.getState(), files).map((r) => [r.path, r.change, r.verdict])).toEqual([
      ['a.txt', 'Remplacé : le fichier existe et sera écrasé', 'Conforme'],
      ['same.txt', 'Identique : rien à écrire', 'Déjà à jour'],
      ['b.txt', 'Nouveau : le fichier sera créé', 'Conforme'],
      ['dir.txt', 'Illisible : pas écrit', 'Pas écrit'],
    ]);
    expect(rowsOf(flow.getState(), files)[3]?.detail).toContain('Un dossier porte ce nom');

    await flow.write();
    const line = flowLine(flow.getState(), 4);
    expect(line.tone).toBe('error');
    expect(line.text).toBe('Écriture dans « Pack » terminée : 1 écrit, 0 refusé, 1 à l’état inconnu, à vérifier.');
    const rows = rowsOf(flow.getState(), files);
    expect(rows.map((r) => [r.path, r.verdict, r.verdictTone])).toEqual([
      ['a.txt', 'Écrit', 'ok'],
      ['same.txt', 'Déjà à jour', 'ok'],
      ['b.txt', 'État inconnu', 'error'],
      ['dir.txt', 'Pas écrit', 'error'],
    ]);
    expect(rows[0]?.detail).toBe('Le fichier a été écrit et relu à l’identique.');
    expect(rows[2]?.detail).not.toBeNull();
  });

  it('a comparison with nothing to change is said in green', async () => {
    const f = fakeFolder({ 'a.txt': 'a' });
    const flow = new ExportFlow();
    await flow.prepare(createPackWriter(f.source, f.target), 'Pack', [file('a.txt', 'a')]);
    expect(flowLine(flow.getState(), 1)).toEqual({ tone: 'ok', text: 'Rien à écrire dans « Pack » : 0 fichier créé, 0 fichier remplacé, 1 identique.' });
  });
});
