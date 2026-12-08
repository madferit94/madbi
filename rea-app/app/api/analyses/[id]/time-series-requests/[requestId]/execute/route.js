import { executeStoredForecast } from '../../../../../../../lib/explicit-forecast.server.mjs';

export async function POST(request, { params }) {
  const json = (body,status=200) => Response.json(body,{status,headers:{'Cache-Control':'no-store'}});
  const input = await request.json().catch(() => null);
  if (typeof input?.input_version !== 'string' || !input.input_version ||
      Object.keys(input).length !== 1) return json({status:'hold',reason:'invalid_request'},400);
  const {id, requestId} = await params;
  try {
    return json(await executeStoredForecast(id,requestId,input.input_version));
  } catch {
    return json({status:'unconfirmed'},503);
  }
}
