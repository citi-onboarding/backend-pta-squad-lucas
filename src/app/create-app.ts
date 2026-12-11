import { randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";

import Anthropic from "@anthropic-ai/sdk";
import cors from "cors";
import express from "express";
import type { Express } from "express";
import rateLimit from "express-rate-limit";
import helmet from "helmet";
import { pinoHttp } from "pino-http";
import swaggerUi from "swagger-ui-express";

import { PrismaChurnRiskRepository } from "../modules/churn-risk/churn-risk.repository.js";
import { createChurnRiskRouter } from "../modules/churn-risk/churn-risk.router.js";
import { ChurnRiskService } from "../modules/churn-risk/churn-risk.service.js";
import { PrismaContractsRepository } from "../modules/contracts/contracts.repository.js";
import { createContractsRouter } from "../modules/contracts/contracts.router.js";
import { createContractsService } from "../modules/contracts/contracts.service.js";
import { PrismaCustomerRefreshRepository } from "../modules/customers/customer-refresh.repository.js";
import { CustomerRefreshService } from "../modules/customers/customer-refresh.service.js";
import { PrismaCustomersRepository } from "../modules/customers/customers.repository.js";
import { createCustomersRouter } from "../modules/customers/customers.router.js";
import { CustomersService } from "../modules/customers/customers.service.js";
import { PrismaDashboardRepository } from "../modules/dashboard/dashboard.repository.js";
import { createDashboardRouter } from "../modules/dashboard/dashboard.router.js";
import { createDashboardService } from "../modules/dashboard/dashboard.service.js";
import { createErpSyncRouter } from "../modules/erp-sync/erp-sync.router.js";
import type { ErpSyncService } from "../modules/erp-sync/erp-sync.service.js";
import { createHistoricalLoadRepository } from "../modules/historical-load/historical-load.repository.js";
import { createHistoricalLoadRouter } from "../modules/historical-load/historical-load.router.js";
import { createHistoricalLoadService } from "../modules/historical-load/historical-load.service.js";
import { createCreditCheck } from "../modules/orders/credit-check.js";
import { PrismaOrderFinanceRepository } from "../modules/orders/order-finance.repository.js";
import { OrderFinanceService } from "../modules/orders/order-finance.service.js";
import { PrismaOrderSendRepository } from "../modules/orders/order-send.repository.js";
import { OrderSendService } from "../modules/orders/order-send.service.js";
import { PrismaOrderTrackingRepository } from "../modules/orders/order-tracking.repository.js";
import { OrderTrackingService } from "../modules/orders/order-tracking.service.js";
import { PrismaOrdersRepository } from "../modules/orders/orders.repository.js";
import {
  createOrdersRouter,
  createProductsRouter,
  sendRateLimited,
} from "../modules/orders/orders.router.js";
import { OrdersService } from "../modules/orders/orders.service.js";
import { PrismaOverdueCustomersRepository } from "../modules/overdue-customers/overdue-customers.repository.js";
import { createOverdueCustomersRouter } from "../modules/overdue-customers/overdue-customers.router.js";
import { createOverdueCustomersService } from "../modules/overdue-customers/overdue-customers.service.js";
import type { AgentModelClient } from "../modules/triage/triage.agent.js";
import {
  createAnthropicModelClient,
  type AnthropicSdk,
} from "../modules/triage/triage.anthropic-client.js";
import {
  createCustomerLookup,
  createTriageReadRepository,
} from "../modules/triage/triage.repository.js";
import { createTriageRouter } from "../modules/triage/triage.router.js";
import { createAgentRunRepository } from "../modules/triage/triage.agent-runs.repository.js";
import { createAgentRunHistoryService } from "../modules/triage/triage.agent-runs.service.js";
import { createPortfolioTriageService } from "../modules/triage/triage.service.js";
import { createTriageTools } from "../modules/triage/triage.tools.js";
import { createUnreadDocumentRepository } from "../modules/triage/triage.unread-documents.repository.js";
import type { Environment } from "../shared/config/env.js";
import type { Database } from "../shared/database/create-database.js";
import { createErpClient } from "../shared/erp/erp-client.js";
import type { ErpClient } from "../shared/erp/erp-client.js";
import { createErpSendSessions } from "../shared/erp/erp-orders.js";
import { createOpenApiDocument } from "../shared/http/openapi.js";
import { notFoundHandler, problemHandler } from "../shared/http/problem.js";
import { getRequestIdentity } from "../shared/http/request-identity.js";
import { createRoleGuard } from "../modules/authentication/role-guard.js";
import { createLogger } from "../shared/logging/logger.js";
import { hashPassword, verifyPassword } from "../shared/security/password.js";
import { AuthenticationRepository } from "../modules/authentication/authentication.repository.js";
import { createAuthenticationRouter } from "../modules/authentication/authentication.router.js";
import { AuthenticationService } from "../modules/authentication/authentication.service.js";
import {
  createSessionToken,
  digestSessionToken,
} from "../modules/authentication/session-token.js";
// <example-item-imports>
import { ExampleItemRepository } from "../modules/example-items/example-item.repository.js";
import { createExampleItemRouter } from "../modules/example-items/example-item.router.js";
import { ExampleItemService } from "../modules/example-items/example-item.service.js";
import {
  createInvitationToken,
  digestInvitationToken,
} from "../modules/user-administration/invitation-token.js";
import { createInvitationRouter } from "../modules/user-administration/invitation.router.js";
import { UserAdministrationRepository } from "../modules/user-administration/user-administration.repository.js";
import { createUserAdministrationRouter } from "../modules/user-administration/user-administration.router.js";
import { UserAdministrationService } from "../modules/user-administration/user-administration.service.js";
// </example-item-imports>

interface CreateAppOptions {
  database: Database;
  environment: Environment;
  // Shared with the scheduler so both respect the one-run-at-a-time rule.
  erpSyncService: ErpSyncService;
  // Reference clock for contract dates; tests pass a fixed one.
  now?: () => Date;
  // Monotonic clock of the ERP send budget in milliseconds; tests spend it.
  erpClock?: () => number;
  // Per-user limit on order sends; on by default outside the test environment.
  limitOrderSends?: boolean;
  // Replaces the provider client built from the environment; tests pass a simulated one.
  triageModel?: AgentModelClient;
  // Replaces the ERP client of the customer refresh; tests pass a fake one.
  customerRefreshErp?: Pick<ErpClient, "erpGet">;
}

// A user waits on a refresh: one retry and a shorter timeout than the
// synchronization, with the same back-off and 429/5xx handling (RN-15).
const REFRESH_ERP_ATTEMPTS = 2;
const REFRESH_ERP_TIMEOUT_MS = 20_000;

// Null when the provider is not configured: triage then answers 503.
function resolveTriageModel(
  options: CreateAppOptions,
): AgentModelClient | null {
  if (options.triageModel !== undefined) {
    return options.triageModel;
  }
  const { ANTHROPIC_API_KEY: apiKey, ANTHROPIC_MODEL: model } =
    options.environment;
  if (apiKey === undefined || model === undefined) {
    return null;
  }
  return createAnthropicModelClient({
    sdk: new Anthropic({ apiKey }) as unknown as AnthropicSdk,
    model,
  });
}

// Each send can spend several calls of the shared ERP key, so one user can
// start only a few per minute.
function createOrderSendLimiter() {
  return rateLimit({
    windowMs: 60_000,
    limit: 10,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    // The role guard ran first, so every request has a user.
    keyGenerator: (_request, response) => getRequestIdentity(response).id,
    handler: (_request, _response, next) => {
      next(sendRateLimited());
    },
  });
}

export function createApp(options: CreateAppOptions): Express {
  const { database, environment } = options;
  const app = express();
  const logger = createLogger(environment);
  const openApiDocument = createOpenApiDocument();

  app.disable("x-powered-by");
  app.use(helmet());
  app.use(
    pinoHttp({
      logger,
      genReqId: (request, response) => {
        const requestId =
          request.headers["x-request-id"]?.toString() ?? randomUUID();
        response.setHeader("x-request-id", requestId);
        return requestId;
      },
      serializers: {
        req: (request: IncomingMessage & { id?: unknown }) => ({
          id: request.id,
          method: request.method,
          url: request.url,
        }),
        res: (response: ServerResponse) => ({
          statusCode: response.statusCode,
        }),
      },
    }),
  );
  app.use(
    cors({
      credentials: true,
      origin(origin, callback) {
        callback(null, !origin || environment.corsOrigins.includes(origin));
      },
    }),
  );
  app.use(express.json({ limit: "1mb" }));
  if (environment.NODE_ENV !== "test") {
    app.use(
      rateLimit({
        windowMs: 60_000,
        limit: 100,
        standardHeaders: "draft-8",
        legacyHeaders: false,
      }),
    );
  }

  app.get("/health/live", (_request, response) =>
    response.json({ status: "ok" }),
  );
  app.get("/health/ready", async (_request, response) => {
    try {
      await database.$queryRaw`SELECT 1`;
      response.json({ status: "ready" });
    } catch {
      response.status(503).json({ status: "not-ready" });
    }
  });
  app.get("/openapi.json", (_request, response) =>
    response.json(openApiDocument),
  );
  app.use("/docs", swaggerUi.serve, swaggerUi.setup(openApiDocument));

  const authenticationService = new AuthenticationService(
    new AuthenticationRepository(database),
    verifyPassword,
    { generate: createSessionToken, digest: digestSessionToken },
    () => new Date(),
  );
  app.use("/api/v1/auth", createAuthenticationRouter(authenticationService));
  const requireRole = createRoleGuard(authenticationService);

  // <example-item-routes>
  const exampleItemService = new ExampleItemService(
    new ExampleItemRepository(database),
  );
  app.use("/api/v1/example-items", createExampleItemRouter(exampleItemService));
  // </example-item-routes>

  // Administrator-only routes require a session of a user with role ADMIN.
  app.use(
    "/api/v1/sync",
    createErpSyncRouter({
      service: options.erpSyncService,
      adminGuard: requireRole("ADMIN"),
    }),
  );

  app.use(
    "/api/v1/historical-load",
    createHistoricalLoadRouter({
      service: createHistoricalLoadService(
        createHistoricalLoadRepository(database),
      ),
      adminGuard: requireRole("ADMIN"),
    }),
  );

  const userAdministrationService = new UserAdministrationService(
    new UserAdministrationRepository(database),
    { generate: createInvitationToken, digest: digestInvitationToken },
    () => new Date(),
    hashPassword,
  );
  app.use(
    "/api/v1/users",
    createUserAdministrationRouter({
      service: userAdministrationService,
      adminGuard: requireRole("ADMIN"),
    }),
  );
  // Public: the invitation token in the body is the only credential.
  app.use(
    "/api/v1/invitations",
    createInvitationRouter(userAdministrationService),
  );

  app.use(
    "/api/v1/contracts",
    createContractsRouter({
      managerGuard: requireRole("MANAGER"),
      service: createContractsService({
        repository: new PrismaContractsRepository(database),
        now: options.now ?? (() => new Date()),
      }),
    }),
  );

  app.use(
    "/api/v1/overdue-customers",
    createOverdueCustomersRouter({
      accessGuard: requireRole("MANAGER", "FINANCE"),
      service: createOverdueCustomersService({
        repository: new PrismaOverdueCustomersRepository(database),
        now: options.now ?? (() => new Date()),
      }),
    }),
  );

  app.use(
    "/api/v1/churn-risk",
    createChurnRiskRouter({
      accessGuard: requireRole("SELLER", "MANAGER", "FINANCE"),
      service: new ChurnRiskService(
        new PrismaChurnRiskRepository(database),
        options.now ?? (() => new Date()),
      ),
    }),
  );

  // A seller reaches only their portfolio; manager and finance reach every
  // customer (RN-08).
  const customersService = new CustomersService(
    new PrismaCustomersRepository(database),
    options.now ?? (() => new Date()),
  );
  app.use(
    "/api/v1/customers",
    createCustomersRouter({
      accessGuard: requireRole("SELLER", "MANAGER", "FINANCE"),
      service: customersService,
      refreshService: new CustomerRefreshService({
        cards: customersService,
        // Creating the client never calls the ERP.
        erp:
          options.customerRefreshErp ??
          createErpClient({
            baseUrl: environment.ERP_API_URL,
            apiKey: environment.ERP_API_KEY,
            timeoutMs: Math.min(
              environment.ERP_REQUEST_TIMEOUT_MS,
              REFRESH_ERP_TIMEOUT_MS,
            ),
            maxAttempts: REFRESH_ERP_ATTEMPTS,
            logger,
          }),
        repository: new PrismaCustomerRefreshRepository(database),
        now: options.now ?? (() => new Date()),
        logger,
      }),
    }),
  );

  app.use(
    "/api/v1/dashboard",
    createDashboardRouter({
      accessGuard: requireRole("MANAGER", "FINANCE"),
      managerGuard: requireRole("MANAGER"),
      service: createDashboardService({
        repository: new PrismaDashboardRepository(database),
        now: options.now ?? (() => new Date()),
      }),
    }),
  );

  const limitOrderSends =
    options.limitOrderSends ?? environment.NODE_ENV !== "test";
  const sendService = new OrderSendService(
    new PrismaOrderSendRepository(database),
    createErpSendSessions({
      baseUrl: environment.ERP_API_URL,
      apiKey: environment.ERP_API_KEY,
      logger,
      ...(options.erpClock ? { now: options.erpClock } : {}),
    }),
  );
  // Creating the client never calls the ERP.
  const ordersErp = createErpClient({
    baseUrl: environment.ERP_API_URL,
    apiKey: environment.ERP_API_KEY,
    timeoutMs: environment.ERP_REQUEST_TIMEOUT_MS,
    logger,
  });
  const checkCredit = createCreditCheck(ordersErp);
  const orders = {
    accessGuard: requireRole("SELLER", "MANAGER"),
    financeGuard: requireRole("FINANCE"),
    trackingGuard: requireRole("SELLER", "MANAGER", "FINANCE"),
    ...(limitOrderSends ? { sendLimiter: createOrderSendLimiter() } : {}),
    sendService,
    // Approval reuses the same send service (RN-07).
    financeService: new OrderFinanceService(
      new PrismaOrderFinanceRepository(database),
      sendService,
      (order) => checkCredit(order, "erp"),
    ),
    trackingService: new OrderTrackingService(
      new PrismaOrderTrackingRepository(database),
      options.now ?? (() => new Date()),
    ),
    service: new OrdersService(new PrismaOrdersRepository(database), ordersErp),
  };
  app.use("/api/v1/orders", createOrdersRouter(orders));
  app.use("/api/v1/products", createProductsRouter(orders));

  const agentRuns = createAgentRunRepository(database);
  app.use(
    "/api/v1/triage",
    createTriageRouter({
      accessGuard: requireRole("SELLER", "MANAGER"),
      history: {
        adminGuard: requireRole("ADMIN"),
        service: createAgentRunHistoryService(agentRuns),
      },
      service: createPortfolioTriageService({
        model: resolveTriageModel(options),
        readsFor: (scope) => {
          const repository = createTriageReadRepository(database, scope);
          return {
            tools: createTriageTools(repository),
            customers: createCustomerLookup(database, scope),
            orderReads: repository,
          };
        },
        unreadDocuments: createUnreadDocumentRepository(database),
        agentRuns,
        prices: {
          inputCentsPerMillionTokens:
            environment.ANTHROPIC_INPUT_CENTS_PER_MILLION_TOKENS,
          outputCentsPerMillionTokens:
            environment.ANTHROPIC_OUTPUT_CENTS_PER_MILLION_TOKENS,
        },
        logger,
      }),
    }),
  );

  app.use(notFoundHandler);
  app.use(problemHandler);

  return app;
}
