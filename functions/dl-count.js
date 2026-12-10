export async function onRequest(context) {
  const { env } = context;
  let n = 0;
  try { n = Number(await env.DL_COUNT.get('downloads')) || 0; } catch (e) {}
  return new Response(JSON.stringify({ downloads: n }), {
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'access-control-allow-origin': '*',
      'cache-control': 'no-store'
    }
  });
}
