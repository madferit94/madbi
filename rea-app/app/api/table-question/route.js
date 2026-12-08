import {answerTableQuestion} from '../../../lib/table-question.server.mjs';

export async function POST(request) {
  let body;
  try {body=await request.json();} catch {return new Response(null,{status:400});}
  if (!body || typeof body!=='object') return new Response(null,{status:400});
  try {return await answerTableQuestion(body);}
  catch {return Response.json({error:'원본을 읽거나 집계를 실행하지 못했습니다.'},{status:500});}
}
