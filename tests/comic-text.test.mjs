import test from 'node:test';
import assert from 'node:assert/strict';
import { plainDesc, descMeta, scoreText, fixMojibake, isEnglish } from '../public/comic-text.js';

test('link lists, other names and trackers go; the story stays (Weeb Central, MangaFire)', () => {
  const weeb = 'Rudo lives in the slums.\n\nAssociated Name(s):\n- Gachi Akuta\n\nTracker(s):\n- [Official Source](https://kodansha.us/x)\n- [AniList](https://anilist.co/manga/1)';
  assert.equal(plainDesc(weeb), 'Rudo lives in the slums.');
  const fire = '★★★★✬ 9.4 (9)\n2022\n\nA ghost story. *(Source: Tokyopop)*\n\n**Original Manga:** [B.Pilz](https://b.com/), [Brite](https://br.jp) \\| [Beltoon](https://bt.jp)\n\n**Alternative Names:**\n- One\n- Two';
  const m = descMeta(fire);
  assert.deepEqual([m.score, m.votes, m.year, m.text], ['9.4', 9, '2022', 'A ghost story. (Source: Tokyopop)']);
  assert.equal(plainDesc('[![](https://i.imgur.com/a.png) Artist’s Pixiv](https://pixiv.net/u/1)\nIn which Bell wins.\nArtist\'s pixiv: [https://www.pixiv.net/en/users...](https://www.pixiv.net/en/users/3)'), 'In which Bell wins.');
  assert.equal(plainDesc('Alternative Raw:\n* [Shop](https://shop.jp/1)\n\nThe story.'), 'The story.');
});

test('escapes, headings, entities and HTML are cleaned; <Title> marks stay', () => {
  assert.equal(plainDesc('He joined the Judo Club \\<Hanpan>, &amp; won.'), 'He joined the Judo Club <Hanpan>, & won.');
  assert.equal(plainDesc('##### NOTES:\nLine<br>two <i>italic</i>'), 'NOTES:\nLine\ntwo italic');
  assert.equal(plainDesc('*Note: Seasons 1~2 have another artist.*'), 'Note: Seasons 1~2 have another artist.');
  assert.equal(plainDesc('...'), '');
});

test('broken UTF-8 is repaired, good text is left alone', () => {
  assert.equal(fixMojibake('â€œThree mealsâ€¦'), '“Three meals…');
  assert.equal(fixMojibake('cafÃ© and â€˜Monster Tamerâ€™'), 'café and ‘Monster Tamer’');
  assert.equal(fixMojibake('Café ★ 9.4 — “fine”'), 'Café ★ 9.4 — “fine”');
});

test('non-English descriptions are not shown; an English part beside another language stays', () => {
  assert.equal(descMeta('세상 모두가 내공을 가질 수 있는 시대. 아직까진 고수라는 존재의 의미가 없지만').text, '');
  assert.equal(descMeta('労働は、ほどほどに。').text, '');
  assert.equal(descMeta('Vicky Tan es una chica dócil y con ansiedad social que vive en la sombra de su hermana, pero un día todo cambia para ella.').text, '');
  assert.equal(descMeta('Two vets look after magical beasts in a world that is leaving them behind.\n\nВ мире, в котором наука победила магию, звери вымирают.').text,
    'Two vets look after magical beasts in a world that is leaving them behind.');
  assert.ok(isEnglish('Pairing: Marco x Ace'));
});

test('scores: one decimal, nothing for missing, zero, off-scale or one-vote ratings', () => {
  assert.equal(scoreText(9), '9.0');
  assert.equal(scoreText(8.237), '8.2');
  assert.equal(scoreText('7.45'), '7.5');
  for (const x of [null, undefined, '', 0, -1, 84, 'abc', NaN]) assert.equal(scoreText(x), null);
  assert.equal(descMeta('✬☆☆☆☆ 1 (1)\n\nA story.').score, null);
  assert.equal(descMeta('★★★★☆ 8.4 (1,204)\n\nA story.').votes, 1204);
});

test('an advert for the studio’s other series before the story goes', () => {
  assert.equal(plainDesc('[From the studio of The Archmage Returns After 4000 Years] Jin Runkandel, the youngest son.'), 'Jin Runkandel, the youngest son.');
  assert.equal(plainDesc('[By the Studio that brought you <Copying Skills with Affinity!> Kim Gwang-oh had it all.'), 'Kim Gwang-oh had it all.');
  assert.equal(plainDesc('From the creators of Shokugeki no Soma, comes the tales of Sanji.'), 'From the creators of Shokugeki no Soma, comes the tales of Sanji.');
});

test('a description only in another language is kept aside with its language named', async () => {
  const { languageOf } = await import('../public/comic-text.js');
  const ko = descMeta('세상 모두가 내공을 가질 수 있는 시대. 아직까진 고수라는 존재의 의미가 없지만');
  assert.equal(ko.text, ''); assert.equal(ko.lang, 'ko'); assert.match(ko.foreign, /^세상/);
  assert.equal(descMeta('労働は、ほどほどに。令和のおサボり様・カナデと愉快な仲間たちが送る').lang, 'ja');
  assert.equal(descMeta('Vicky Tan es una chica dócil y con ansiedad social que vive en la sombra de su hermana, pero un día todo cambia para ella.').lang, 'es');
  assert.equal(descMeta('Um espadachim conhecido como o Imortal fecha os olhos após executar sua missão, mas acorda em um mundo novo.').lang, 'pt');
  assert.equal(descMeta('A story in English.').foreign, '');
  assert.equal(languageOf('A perfectly ordinary English sentence about a boy and his dog.'), null);
});
