import { handleRequest } from '../server.mjs';

export default function cropCare(request, response) {
  if (!process.env.CROP_CARE_API_URL) {
    return response.writeHead(503, { 'Content-Type':'application/json', 'Cache-Control':'no-store' })
      .end(JSON.stringify({ detail:'Crop Care service unavailable' }));
  }
  const url = new URL(request.url, 'http://localhost');
  const route = url.searchParams.get('carePreviewPath');
  if (route) {
    if (!/^[/a-z0-9-]+$/i.test(route)) return response.writeHead(404).end();
    url.searchParams.delete('carePreviewPath');
    request.url = '/api/care/v1/' + route.replace(/^\/+/, '') + url.search;
  } else if (!url.pathname.startsWith('/api/care/v1/')) {
    return response.writeHead(404).end();
  }
  return handleRequest(request, response);
}
