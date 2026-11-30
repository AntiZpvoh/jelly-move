export function isJsonResponse(response) {
  const type = response.headers.get('content-type') ?? '';
  return response.ok && type.includes('json');
}

export function normalizeModelBase(input, base = 'http://localhost/') {
  const trimmed = String(input ?? '').trim();
  if (!trimmed) {
    throw new Error('Enter a model address.');
  }

  let url;
  try {
    url = new URL(trimmed, base);
  } catch {
    throw new Error('That model address is not valid.');
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('The model address needs to be http or https.');
  }

  let path = url.pathname;
  if (path.endsWith('/model.json')) path = path.slice(0, -'model.json'.length);
  else if (path.endsWith('/metadata.json')) path = path.slice(0, -'metadata.json'.length);
  if (!path.endsWith('/')) path += '/';

  url.pathname = path;
  url.search = '';
  url.hash = '';
  return url.href;
}

export function classifyModelFiles(files) {
  const list = Array.from(files ?? []);
  const model = list.find((file) => file.name === 'model.json');
  const metadata = list.find((file) => file.name === 'metadata.json');
  const weights = list.find((file) => file.name.endsWith('.bin'));
  if (!model || !metadata || !weights) {
    throw new Error('Choose model.json, metadata.json, and the weights .bin file together.');
  }
  return { model, metadata, weights };
}
