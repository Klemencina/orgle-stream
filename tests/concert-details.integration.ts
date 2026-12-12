import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { NextRequest } from 'next/server'

const url = new URL(process.env.TEST_DATABASE_URL || 'file:///missing')
if (!['localhost', '127.0.0.1'].includes(url.hostname) || url.pathname !== '/orgle_test') {
  throw new Error('Tests require a local orgle_test database')
}
process.env.DATABASE_URL = url.toString()

test('concert details include both program languages without fetching every concert translation', async () => {
  const { prisma } = await import('../src/lib/db')
  const { GET } = await import('../src/app/api/concerts/[id]/route')
  after(() => prisma.$disconnect())
  const { id } = await prisma.concert.create({ data: {
    date: new Date(),
    translations: { create: ['sl', 'it'].map(locale => ({
      locale, title: 'Title ' + locale, venue: 'Koper', description: 'Description ' + locale,
    })) },
    program: { create: [1, 0].map(order => ({
      order, translations: { create: ['sl', 'original', 'it'].map(locale => ({
        locale, title: locale + order, composer: 'Composer', subtitles: ['Movement'],
      })) },
    })) },
  } })
  const read = (query: string) => GET(new NextRequest(`http://localhost/api/concerts/${id}?${query}`), {
    params: Promise.resolve({ id }),
  })
  try {
    const details = await (await read('locale=it&programTranslations=true')).json()
    const localized = await (await read('locale=it')).json()
    const editing = await (await read('allTranslations=true')).json()
    assert.equal(details.title, 'Title it')
    assert.deepEqual({ ...details, program: localized.program }, localized)
    assert.equal(localized.program[0].title, 'sl0')
    assert.equal(localized.program[0].translations, undefined)
    assert.equal(details.translations, undefined)
    assert.equal(editing.translations.length, 2)
    assert.equal(editing.program[0].translations.length, 3)
    assert.deepEqual(details.program.map((p: { order: number }) => p.order), [0, 1])
    for (const piece of details.program) {
      assert.deepEqual(piece.translations.sort((a: { locale: string }, b: { locale: string }) => a.locale.localeCompare(b.locale)),
        ['original', 'sl'].map(locale => ({
          locale, title: locale + piece.order, composer: 'Composer', subtitles: ['Movement'],
        })))
    }
    assert.equal((await read('locale=en&programTranslations=true')).status, 404)
    await prisma.concert.update({ where: { id }, data: { isVisible: false } })
    assert.equal((await read('locale=it&programTranslations=true')).status, 404)
  } finally {
    await prisma.concert.delete({ where: { id } })
  }
})
