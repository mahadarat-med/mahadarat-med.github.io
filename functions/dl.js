export async function onRequest(context) {
  const { env } = context;
  try {
    const cur = Number(await env.DL_COUNT.get('downloads')) || 0;
    await env.DL_COUNT.put('downloads', String(cur + 1));
  } catch (e) {}
  return new Response(null, {
    status: 302,
    headers: {
      'Location': 'https://mahadarat-med.github.io/mahadarat/medoria.apk',
      'Cache-Control': 'no-store'
    }
  });
}
