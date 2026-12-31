import { type Env, handle } from '../../server/api';
export const onRequest: PagesFunction<Env> = ({ request, env }) => handle(request, env);
