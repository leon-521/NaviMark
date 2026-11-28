import { Hono } from 'hono';
import type { AppVariables } from '../middleware/auth.js';
import { aiRoutes } from './ai.routes.js';
import { authRoutes } from './auth.routes.js';
import { backupsRoutes } from './backups.routes.js';
import { workspaceRoutes } from './bookmarks.routes.js';
import { governanceRoutes } from './governance.routes.js';
import { openApiRoutes } from './openapi.js';
import { opsRoutes } from './ops.routes.js';
import { publicRoutes } from './public.routes.js';
import { setupRoutes } from './setup.routes.js';
import { engineRoutes, transferRoutes } from './transfer.routes.js';
import { todosRoutes, widgetsRoutes } from './widgets.routes.js';

export const apiV1Router = new Hono<{ Variables: AppVariables }>();

apiV1Router.route('/setup', setupRoutes);
apiV1Router.route('/public', publicRoutes);
apiV1Router.route('/auth', authRoutes);
apiV1Router.route('/workspace', workspaceRoutes);
apiV1Router.route('/ops', opsRoutes);
apiV1Router.route('/ai', aiRoutes);
apiV1Router.route('/governance', governanceRoutes);
apiV1Router.route('/transfer', transferRoutes);
apiV1Router.route('/engines', engineRoutes);
apiV1Router.route('/widgets', widgetsRoutes);
apiV1Router.route('/todos', todosRoutes);
apiV1Router.route('/backups', backupsRoutes);
apiV1Router.route('/openapi.json', openApiRoutes);
