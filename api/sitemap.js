import { createClient } from '@supabase/supabase-js'

const BASE_URL = 'https://www.seshwars.com'
const PAGE_SIZE = 1000

export default async function handler(req, res) {
  const supabase = createClient(
    process.env.VITE_SUPABASE_URL,
    process.env.VITE_SUPABASE_ANON_KEY
  )

  const slugs = []
  let offset = 0
  while (true) {
    const { data, error } = await supabase
      .from('spots')
      .select('slug')
      .eq('visibility', 'public')
      .eq('moderation_status', 'approved')
      .range(offset, offset + PAGE_SIZE - 1)
    if (error || !data?.length) break
    for (const row of data) slugs.push(row.slug)
    if (data.length < PAGE_SIZE) break
    offset += PAGE_SIZE
  }

  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

  const staticUrls = ['/', '/privacy', '/terms'].map(
    (path) => `  <url><loc>${esc(BASE_URL + path)}</loc></url>`
  )
  const spotUrls = slugs.map(
    (slug) => `  <url><loc>${esc(`${BASE_URL}/spots/${slug}`)}</loc></url>`
  )

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${[...staticUrls, ...spotUrls].join('\n')}
</urlset>`

  res.setHeader('Content-Type', 'application/xml; charset=utf-8')
  res.setHeader('Cache-Control', 's-maxage=21600, stale-while-revalidate=3600')
  res.status(200).send(xml)
}
