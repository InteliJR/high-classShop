# Arquitetura do Backend — BMF Lux Brokerage

## 1) Visão geral

O backend é uma API NestJS com Prisma/PostgreSQL, organizada por módulos de domínio em `backend/src/features`, com autenticação JWT/cookies, autorização por roles e integrações externas para assinatura digital, agenda e comunicação.

- Runtime: Node.js + NestJS
- Persistência: Prisma Client + PostgreSQL
- Prefixo global de API: `/api`
- CORS com credenciais: habilitado
- Guardas globais: autenticação e roles
- Filtro global: tratamento de exceções Prisma

Arquivos principais:
- `backend/src/main.ts`
- `backend/src/app.module.ts`
- `backend/src/auth/auth.guard.ts`
- `backend/src/shared/guards/roles.guard.ts`
- `backend/src/shared/filters/prisma-exception.filter.ts`

---

## 2) Estrutura de pastas e responsabilidades

### `backend/src/auth`
Responsável por autenticação e sessão.
- Login, refresh, logout, registro e validação de token de convite.
- Guard JWT global e helpers para geração/validação de tokens.

### `backend/src/aws`
Serviços de infraestrutura AWS.
- `s3.service.ts`: upload e URL assinada de imagens.
- `ses.service.ts`: envio de e-mails transacionais.

### `backend/src/features`
Domínios de negócio da plataforma.
- `aircrafts`, `boats`, `cars`: CRUD de produtos, importação CSV e template.
- `appointments`: agenda, pendências e sincronização com Calendly.
- `companies`, `consultants`, `specialists`, `users`: gestão de atores.
- `consultant`: carteira do assessor e convite de clientes.
- `customer-advisors`: convite de assessor pessoal por cliente, aceite via link e painel do assessor.
- `processes`: fluxo comercial (SCHEDULING → NEGOTIATION → ...).
- `proposals`: propostas e contrapropostas.
- `contracts`: pré-preenchimento, geração, preview e envio de contrato.
- `meetings`: sessão de reunião, antecipação e transição de processo.
- `notifications`: templates de e-mail transacional via AWS SES.
- `dashboard`, `settings`, `platform-company`, `drive-import`, `product-import-jobs`.

### `backend/src/providers`
Provedores externos encapsulados.
- `docusign`: client, service e webhook (com validação de assinatura).

### `backend/src/prisma`
Acesso a banco.
- `PrismaModule` + `PrismaService`.

### `backend/src/shared`
Cross-cutting concerns.
- decorators (`@Public`, `@Roles`), guards, filtros, DTOs utilitários e validadores.

### `backend/src/health`
Endpoints públicos de saúde da aplicação.

### `backend/prisma`
Schema, migrations e scripts de manutenção/seed.

---

## 3) Mapa de módulos (função de cada módulo)

- `AuthModule`: autenticação, sessão e identidade do usuário.
- `CarsModule`, `BoatsModule`, `AircraftsModule`: catálogo por categoria.
- `CompaniesModule`, `ConsultantsModule`, `SpecialistsModule`, `UsersModule`: gestão administrativa.
- `ConsultantModule`: gestão de clientes do assessor (invite/link).
- `CustomerAdvisorsModule`: convite/aceite de assessor pessoal por cliente; painel de clientes assessorados.
- `ProcessesModule`: orquestra processo comercial e estados.
- `AppointmentsModule`: agendamentos e ciclo de sincronização com Calendly.
- `ProposalsModule`: negociação financeira.
- `ContractsModule`: pipeline de contrato com DocuSign.
- `MeetingsModule`: sala e encerramento de reunião.
- `DashboardModule`: indicadores operacionais.
- `SettingsModule`: parâmetros de negócio configuráveis.
- `PlatformCompanyModule`: dados da empresa da plataforma.
- `DriveImportModule`: ingestão de imagens do Google Drive.
- `ProductImportJobsModule`: jobs assíncronos de importação CSV.
- `DocusignModule`: integração de assinatura digital e webhook.
- `HealthModule`: healthcheck.
- `PrismaModule`: persistência.

---

## 4) Endpoints, payloads e respostas

> Prefixo global: todos os endpoints abaixo são servidos sob `/api`.

Formato usado nesta seção:

```json
payload:
{
  "id": "",
  "filters": ""
}

resposta:
{
  "id": "",
  "object": ""
}
```

## 4.1 Auth
Controller: `backend/src/auth/auth.controller.ts`

- `POST /auth/register`
  - limite: 10 requisições por IP a cada 15 minutos; acima disso, responde 429
  - payload:
```json
{
  "name": "",
  "surname": "",
  "email": "",
  "password": "",
  "role": "CUSTOMER"
}
```
  - resposta:
```json
{
  "success": true,
  "message": "",
  "data": {
    "user": {
      "id": "",
      "email": ""
    }
  }
}
```
- `POST /auth/validate-referral`
  - payload:
```json
{
  "token": ""
}
```
  - resposta:
```json
{
  "success": true,
  "data": {
    "inviter": {
      "id": "",
      "name": ""
    },
    "expiresAt": ""
  }
}
```
- `POST /auth/login`
  - payload:
```json
{
  "email": "",
  "password": ""
}
```
  - resposta:
```json
{
  "success": true,
  "data": {
    "access_token": "",
    "user": {
      "id": "",
      "role": ""
    }
  }
}
```
- `POST /auth/refresh`
  - payload:
```json
{}
```
  - resposta:
```json
{
  "success": true,
  "data": {
    "access_token": "",
    "user": {
      "id": ""
    }
  }
}
```
- `GET /auth/me`
  - payload:
```json
{}
```
  - resposta:
```json
{
  "id": "",
  "name": "",
  "email": "",
  "role": ""
}
```
- `POST /auth/logout`
  - payload:
```json
{}
```
  - resposta:
```json
{
  "success": true,
  "message": "Logout realizado"
}
```

## 4.2 Health
Controller: `backend/src/health/health.controller.ts`

- `GET /health`
  - payload:
```json
{}
```
  - resposta:
```json
{
  "status": "ok",
  "timestamp": "",
  "service": "bmf-lux-brokerage-backend",
  "environment": ""
}
```
- `GET /health/detailed`
  - payload:
```json
{}
```
  - resposta:
```json
{
  "status": "ok",
  "config": {
    "hasDatabase": true,
    "hasAwsConfig": true,
    "hasJwtSecrets": true,
    "hasDocuSign": true
  }
}
```

## 4.3 Products (cars, boats, aircrafts)
Controllers:
- `backend/src/features/cars/cars.controller.ts`
- `backend/src/features/boats/boats.controller.ts`
- `backend/src/features/aircrafts/aircrafts.controller.ts`

Cada domínio expõe:
- `POST /cars|boats|aircrafts`
  - payload:
```json
{
  "marca": "",
  "modelo": "",
  "valor": 0,
  "estado": "",
  "ano": 0,
  "specialist_id": "",
  "images": []
}
```
  - resposta:
```json
{
  "id": 0,
  "marca": "",
  "modelo": "",
  "images": []
}
```
- `POST /cars|boats|aircrafts/import-csv` — aceita `.xlsx` (template) ou `.csv`. Só `valor` e `currency` (`BRL`/`USD`) são obrigatórios. Sem `identificador`, o import gera `auto-<hash>` a partir da linha inteira, inclusive `valor`, `currency` e `folder_url` (normalizados: `450000` = `450000.00`; link da pasta comparado pelo ID do Drive). Reimportar a linha idêntica atualiza o mesmo produto (e reativa se estiver desativado); mudar qualquer dado, inclusive o preço, cria outro produto. Para atualizar uma linha depois, preencha o `identificador`. A prévia (`impact.autoIdentifierNewItems`/`autoIdentifierReactivatedItems`) e o resultado (`autoIdentifierCreatedCount`/`autoIdentifierReactivatedCount`) mostram quantas linhas sem identificador criam ou reativam produto. `folder_url` precisa ser link ou ID de pasta do Drive; no `.xlsx`, hyperlink e fórmula `HYPERLINK` valem pelo destino (só nessa coluna). Na criação, campos vazios viram padrão: `marca` = tipo (Carro/Lancha/Aeronave), `modelo` = identificador, `estado` = "não informado", `ano` = null; no update, campos vazios não sobrescrevem o que existe.
  - payload:
```json
{
  "file": "multipart/form-data"
}
```
  - resposta:
```json
{
  "jobId": "",
  "status": "PENDING"
}
```
- `GET /cars|boats|aircrafts/import-template`
  - payload:
```json
{}
```
  - resposta: arquivo `template_<tipo>.xlsx` com a aba "Produtos" (só cabeçalho) e a aba "Instruções" (coluna, obrigatório, formato, exemplo, como preencher), geradas de `backend/src/shared/constants/product-columns.ts`.
- `GET /cars|boats|aircrafts`
  - payload:
```json
{
  "page": 1,
  "perPage": 20,
  "filters": {}
}
```
  - resposta:
```json
{
  "data": [],
  "meta": {
    "pagination": {},
    "filters": {}
  }
}
```
- `GET /cars|boats|aircrafts/:id`
  - payload:
```json
{
  "id": 0
}
```
  - resposta:
```json
{
  "id": 0,
  "marca": "",
  "modelo": "",
  "images": []
}
```
- `PATCH /cars|boats|aircrafts/:id`
  - payload:
```json
{
  "id": 0,
  "fields": {
    "valor": 0
  }
}
```
  - resposta:
```json
{
  "id": 0,
  "updated": true
}
```
- `PATCH /cars|boats|aircrafts/:id/specialist` (somente ADMIN) — transfere o produto para outro especialista ativo da mesma especialidade. `409 PRODUCT_HAS_OPEN_PROCESSES` se houver processo não concluído/rejeitado ou agendamento pendente/agendado; `409 PRODUCT_IDENTIFIER_CONFLICT` se o especialista de destino já tiver produto com o mesmo `identificador`; processos antigos mantêm o especialista original. Auditado como `PRODUCT_TRANSFER`.
  - payload:
```json
{
  "specialist_id": "uuid"
}
```
  - resposta:
```json
{
  "fromSpecialistId": "uuid",
  "toSpecialistId": "uuid"
}
```
- `GET /cars|boats|aircrafts/admin/all` (ADMIN e SPECIALIST) — gestão de produtos, com ativos e inativos. Query: `page`, `perPage`, `search`, `status=active|inactive` (ausente traz os dois), `target_specialist_id`. O especialista vê só os próprios; o admin com `target_specialist_id` vê os daquele especialista e, sem ele, a lista geral de todos. Cada item traz `owner_block`: `null` quando o admin pode agir em nome do dono ou o motivo quando não pode (dono inativo, sem papel de especialista, de outra especialidade ou ausente); nesses casos só a transferência e a desativação funcionam (sem dono, só a transferência).
- `PATCH /cars|boats|aircrafts/:id/reactivate` (ADMIN e SPECIALIST) — devolve ao catálogo um produto desativado (`is_active: true`, limpa `deactivated_at`). Acesso: o especialista dono ou o admin com o `target_specialist_id` do dono, que precisa poder ser representado (`owner_block: null`). Auditado como `PRODUCT_REACTIVATE`. Resposta: `{ "ok": true }`.
- `DELETE /cars|boats|aircrafts/:id` — desativa (exclusão lógica, `is_active: false`); processos, propostas e contratos vinculados ficam intactos. Acesso: o especialista dono ou o admin com o `target_specialist_id` do dono, mesmo que o dono esteja excluído, inativo ou tenha mudado de papel ou especialidade. Auditado como `PRODUCT_DEACTIVATE`.
  - payload:
```json
{
  "id": 0
}
```
  - resposta:
```json
{
  "success": true,
  "message": "Removido"
}
```

## 4.4 Companies
Controller: `backend/src/features/companies/companies.controller.ts`

- `GET /companies`
  - payload:
```json
{}
```
  - resposta:
```json
[
  {
    "id": "",
    "name": "",
    "cnpj": ""
  }
]
```
- `POST /companies`
  - payload:
```json
{
  "name": "",
  "cnpj": "",
  "commission_rate": 0
}
```
  - resposta:
```json
{
  "id": "",
  "name": "",
  "cnpj": ""
}
```
- `GET /companies/:id/specialists`
  - payload:
```json
{
  "id": "",
  "page": 1,
  "perPage": 20
}
```
  - resposta:
```json
{
  "data": [],
  "pagination": {}
}
```
- `GET /companies/:id`
  - payload:
```json
{
  "id": ""
}
```
  - resposta:
```json
{
  "id": "",
  "name": "",
  "cnpj": ""
}
```
- `PUT /companies/:id`
  - payload:
```json
{
  "id": "",
  "fields": {}
}
```
  - resposta:
```json
{
  "id": "",
  "updated": true
}
```
- `DELETE /companies/:id`
  - payload:
```json
{
  "id": ""
}
```
  - resposta:
```json
{
  "success": true
}
```

## 4.5 Consultants / Consultant / Specialists / Users
Controllers:
- `backend/src/features/consultants/consultants.controller.ts`
- `backend/src/features/consultant/consultant.controller.ts`
- `backend/src/features/specialists/specialists.controller.ts`
- `backend/src/features/users/users.controller.ts`

### Consultants (cadastro)
- `GET /consultants`
```json
payload:
{}

resposta:
[
  { "id": "", "name": "", "email": "" }
]
```
- `POST /consultants` (payload create)
```json
payload:
{ "name": "", "surname": "", "email": "", "cpf": "", "rg": "" }

resposta:
{ "id": "", "name": "", "email": "" }
```
- `GET /consultants/:id`
```json
payload:
{ "id": "" }

resposta:
{ "id": "", "name": "", "email": "" }
```
- `PUT /consultants/:id` (payload update)
```json
payload:
{ "id": "", "fields": {} }

resposta:
{ "id": "", "updated": true }
```
- `DELETE /consultants/:id`
```json
payload:
{ "id": "" }

resposta:
{ "success": true }
```

### Consultant (carteira do assessor)
- `GET /consultant/clients`
- `POST /consultant/invite` (payload: `SendInvitationDto`)
- `PUT /consultant/clients/:id` (payload update de cliente)
- `DELETE /consultant/clients/:id`

```json
payload:
{ "id": "", "email": "" }

resposta:
{ "success": true, "data": {} }
```

### Specialists
- `GET /specialists`
- `GET /specialists/grouped-by-category`
- `POST /specialists`
- `GET /specialists/:id`
- `PUT /specialists/:id`
- `DELETE /specialists/:id`

```json
payload:
{ "id": "", "speciality": "CAR" }

resposta:
{ "id": "", "name": "", "speciality": "CAR" }
```

### Users
- `GET /users` (query `GetUsersDto`)
- `GET /users/:id`
- `PATCH /users/:id` (payload `UpdateUserDto`)

```json
payload:
{ "id": "", "role": "CUSTOMER", "page": 1, "perPage": 20 }

resposta:
{ "success": true, "data": [] }
```

## 4.6 Settings / Platform Company / Dashboard
Controllers:
- `backend/src/features/settings/settings.controller.ts`
- `backend/src/features/platform-company/platform-company.controller.ts`
- `backend/src/features/dashboard/dashboard.controller.ts`

### Settings
- `GET /settings`
- `GET /settings/:key`
- `PATCH /settings/:key` (payload `UpdateSettingDto`)

```json
payload:
{ "key": "minimum_proposal_enabled", "value": "true" }

resposta:
{ "success": true, "data": { "key": "", "value": "" } }
```

### Platform Company
- `GET /platform-company`
- `PUT /platform-company` (payload update)

```json
payload:
{ "name": "", "cnpj": "", "bank": "" }

resposta:
{ "id": "", "name": "", "cnpj": "" }
```

### Dashboard
- `GET /dashboard/stats`
- `GET /dashboard/specialist-stats/:specialistId`

```json
payload:
{ "specialistId": "" }

resposta:
{ "activeProcesses": 0, "conversionRate": 0 }
```

## 4.7 Processes
Controller: `backend/src/features/processes/processes.controller.ts`

- `POST /processes`
  - payload:
```json
{
  "client_id": "",
  "specialist_id": "",
  "product_type": "CAR",
  "product_id": 0
}
```
  - resposta:
```json
{
  "success": true,
  "data": {
    "id": "",
    "status": "SCHEDULING"
  }
}
```
- `GET /processes`
  - payload:
```json
{
  "page": 1,
  "perPage": 20,
  "filters": {}
}
```
  - resposta:
```json
{
  "success": true,
  "data": []
}
```
- `GET /processes/:id`
  - Resposta: processo detalhado
- `GET /processes/specialist/:specialistId`
  - Query: filtros opcionais (`status`, `search`, `sortBy`, `order`)
  - Resposta: processos do especialista
- `PATCH /processes/:id/status`
  - payload:
```json
{
  "id": "",
  "status": "NEGOTIATION",
  "notes": ""
}
```
  - resposta:
```json
{
  "success": true,
  "data": {
    "id": "",
    "status": "NEGOTIATION"
  }
}
```
- `PATCH /processes/:id/assign-product`
  - Payload: `AssignProductToProcessDto`
  - Resposta: processo com produto atribuído
- `GET /processes/:id/completion-reason`
  - Resposta: motivo de conclusão/rejeição
- `GET /processes/:id/with-contract`
  - Resposta: processo com contrato ativo/anexado
- `GET /processes/client/:clientId`
  - Query: paginação
  - Resposta: processos do cliente
- `PATCH /processes/:id/reject`
  - Payload: `RejectProcessDto`
  - Resposta: processo rejeitado
  - Regra: bloqueado com agendamento em aberto ou reunião ativa. Em `SCHEDULING`, um agendamento `PENDING` precisa ser cancelado antes; se ele já foi confirmado e a reunião não foi encerrada, só o especialista (ou o admin que o representa) recusa, depois do horário marcado, e precisa enviar `meeting_happened`: `false` cancela o agendamento (`CANCELLED`), `true` o conclui (`COMPLETED`). Se a sala estiver aberta, a recusa a encerra. Nas etapas seguintes, a recusa é liberada quando a reunião foi encerrada ou o horário marcado passou, e o agendamento é concluído junto
- `POST /processes/:id/confirm-appointment`
  - Payload: vazio
  - Resposta: transição de estado para negociação
- `POST /processes/:id/cancel-appointment`
  - Payload: vazio
  - Resposta: cancelamento com limpeza de vínculo de agenda/processo
  - Regra: só para agendamento `PENDING`, porque apaga o processo e o agendamento. Depois de confirmado, use `PATCH /processes/:id/reject`

## 4.8 Appointments + Calendly
Controllers:
- `backend/src/features/appointments/appointments.controller.ts`
- `backend/src/features/appointments/calendly.controller.ts`

### Appointments
- `GET /appointments/check`
  - Apenas `CUSTOMER` (outros papéis: 403). O cliente vem do JWT; enviar `client_id` retorna 400.
  - Query: `specialist_id`, `product_type` (`CAR` | `BOAT` | `AIRCRAFT`), `product_id`
  - `exists`: há processo **ativo** (`SCHEDULING`…`DOCUMENTATION`) do cliente para o produto — é a trava anti-duplicidade do agendamento.
  - `process`: o processo ativo ou, sem ativo, o `COMPLETED`/`REJECTED` mais recente (`null` se nunca houve). O histórico expõe só `status` + `changed_at`; o motivo de rejeição não é retornado.
  - Campos de agendamento só para agendamento vigente (`PENDING`/`SCHEDULED`); senão `null`. `specialist_contact_email` só para pedido `EMAIL`.
  - resposta (processo ativo):
```json
{
  "success": true,
  "data": {
    "exists": true,
    "appointment_id": null,
    "process_id": "uuid",
    "appointment_status": null,
    "scheduling_method": null,
    "appointment_datetime": null,
    "process": {
      "id": "uuid",
      "status": "NEGOTIATION",
      "is_active": true,
      "status_history": [
        { "status": "SCHEDULING", "changed_at": "2026-10-01T12:00:00.000Z" },
        { "status": "NEGOTIATION", "changed_at": "2026-10-03T12:00:00.000Z" }
      ]
    }
  }
}
```
  - resposta (sem processo ativo): `{ "exists": false, "process": { "status": "REJECTED", "is_active": false, ... } | null }`
- `GET /appointments`
  - Query: paginação
  - Resposta: lista de agendamentos do usuário
- `POST /appointments`
  - Payload: `CreateAppointmentDto`
  - Resposta: agendamento criado
- `GET /appointments/:id`
  - Resposta: detalhe do agendamento
- `PUT /appointments/:id/status`
  - Payload: `UpdateAppointmentStatusDto`
  - Resposta: status atualizado
  - Regra: `CANCELLED` só a partir de `PENDING`
- `POST /appointments/pending`
  - payload:
```json
{
  "client_id": "",
  "specialist_id": "",
  "product_type": "CAR",
  "product_id": 0,
  "notes": ""
}
```
  - resposta:
```json
{
  "success": true,
  "data": {
    "id": "",
    "status": "PENDING"
  }
}
```
- `GET /appointments/pending`
  - Query: paginação
  - Resposta: pendências do especialista
- `POST /appointments/pending/:id/confirm`
  - Payload: `{ appointment_datetime? }`
  - Resposta: pendência confirmada
- `POST /appointments/pending/:id/cancel`
  - Payload: vazio
  - Resposta: pendência cancelada
- `POST /appointments/pending/:id/calendly-scheduled`
  - Payload: `CalendlyScheduledDto`
  - Resposta: status de sync da agenda
- `GET /appointments/:id/calendly-sync-status`
  - Resposta: estado de sincronização com Calendly

### Calendly OAuth / Webhook
- `GET /appointments/calendly/oauth/authorize`
  - payload:
```json
{}
```
  - resposta:
```json
{
  "success": true,
  "data": {
    "authorize_url": ""
  }
}
```
- `GET /appointments/calendly/oauth/status`
  - Resposta: estado da conexão OAuth
- `POST /appointments/calendly/oauth/disconnect`
  - Resposta: confirmação de desconexão
- `GET /appointments/calendly/oauth/callback` (público)
  - Query: `code`, `state`
  - Resposta: redirecionamento para frontend com resultado
- `POST /appointments/calendly/webhook` (público)
  - payload:
```json
{
  "event": "invitee.created",
  "payload": {}
}
```
  - resposta:
```json
{
  "success": true,
  "message": "Webhook processado"
}
```

## 4.9 Proposals
Controller: `backend/src/features/proposals/proposals.controller.ts`

- `POST /proposals`
  - payload:
```json
{
  "process_id": "",
  "proposed_value": 0,
  "message": ""
}
```
  - resposta:
```json
{
  "success": true,
  "data": {
    "id": "",
    "status": "PENDING"
  }
}
```
- `GET /proposals/processes/:processId/proposals`
  - Resposta: lista de propostas + metadados de negociação
- `GET /proposals/:id`
  - Resposta: detalhe da proposta
- `PATCH /proposals/:id/accept`
  - Payload: `RespondProposalDto`
  - Resposta: proposta aceita e efeitos no processo
- `PATCH /proposals/:id/reject`
  - Payload: `RespondProposalDto`
  - Resposta: proposta rejeitada

## 4.10 Contracts + DocuSign
Controllers:
- `backend/src/features/contracts/contracts.controller.ts`
- `backend/src/providers/docusign/webhook/webhook.controller.ts`
- `backend/src/providers/docusign/docusign-test.controller.ts`

### Contracts
- `GET /contracts/prefill/:processId`
  - payload:
```json
{
  "processId": ""
}
```
  - resposta:
```json
{
  "success": true,
  "data": {
    "process_id": "",
    "buyer": {},
    "seller": {},
    "product": {}
  }
}
```
- `POST /contracts/generate`
  - payload:
```json
{
  "process_id": "",
  "buyer_name": "",
  "seller_name": "",
  "vehicle_model": ""
}
```
  - resposta:
```json
{
  "success": true,
  "data": {
    "id": "",
    "process_id": "",
    "status": "PENDING"
  }
}
```
- `POST /contracts/preview`
  - Payload: `PreviewContractDto` (inclui `return_url`)
  - Resposta: `preview_url`, `envelope_id`, `expires_at`
- `POST /contracts/send/:envelopeId`
  - Payload: `PreviewContractDto` (dados do formulário)
  - Resposta: contrato enviado/registrado
- `POST /contracts/cancel-preview/:envelopeId`
  - Payload: vazio
  - Resposta: confirmação de cancelamento

### Webhook DocuSign
- `POST /docusign/webhook` (público)
  - payload:
```json
{
  "event": "envelope-completed",
  "data": {}
}
```
  - resposta:
```json
{
  "success": true,
  "message": "Evento recebido"
}
```

### Endpoint de teste
- `POST /test/envelope`
  - payload:
```json
{
  "process_id": "",
  "email": ""
}
```
  - resposta:
```json
{
  "success": true,
  "data": {}
}
```

## 4.11 Drive Import e Product Import Jobs
Controllers:
- `backend/src/features/drive-import/drive-import.controller.ts`
- `backend/src/features/product-import-jobs/product-import-jobs.controller.ts`

- `POST /drive-import/images`
  - payload:
```json
{
  "folder_url": "",
  "product_type": "CAR"
}
```
  - resposta:
```json
{
  "success": true,
  "data": {
    "imported": 0,
    "errors": []
  }
}
```
- `GET /product-import-jobs/:jobId`
  - payload:
```json
{
  "jobId": ""
}
```
  - resposta:
```json
{
  "jobId": "",
  "status": "PROCESSING",
  "done": false,
  "result": {}
}
```

## 4.12 Meetings
Controller: `backend/src/features/meetings/meetings.controller.ts`

- `GET /meetings/process/:processId`
  - payload:
```json
{
  "processId": ""
}
```
  - resposta:
```json
{
  "success": true,
  "data": {
    "id": "",
    "meet_link": "",
    "is_active": true
  }
}
```
- `POST /meetings/process/:processId/start`
  - payload:
```json
{
  "context": ""
}
```
  - resposta:
```json
{
  "success": true,
  "data": {
    "id": "",
    "meet_link": ""
  }
}
```
- `POST /meetings/process/:processId/end`
  - Payload: opcional
  - Resposta: sessão encerrada
- `POST /meetings/process/:processId/conversation-done`
  - Payload: opcional
  - Resposta: fechamento de conversa + transição do processo
  - Efeito: conclui o agendamento (`SCHEDULED` → `COMPLETED`), inclusive em consultoria ainda sem produto

---

## 5) Integrações externas e fluxos

## 5.1 AWS S3
- Entrada: criação/edição de produtos, importação de imagens.
- Fluxo: imagem (base64/url/buffer) → upload S3 → persistência de URL em tabela de imagens.
- Deleção: `deleteObject(key)` (single, best-effort) e `deleteObjects(keys[])` (batch, chunks de 1000). Usados em reimport via Drive para substituição total de imagens.
- Compatível com Cloudflare R2 via `AWS_ENDPOINT` + `forcePathStyle: true`.
- Serviço: `backend/src/aws/s3.service.ts`.

## 5.2 AWS SES
- Entrada: eventos de domínio (agendamento, reunião, proposta, contrato, assessor).
- Fluxo: evento → `NotificationService` → template HTML → `SesService.sendEmail()` → SES.
- Todos fire-and-forget via `setImmediate()` — nunca bloqueiam transações.
- Circuit breaker: 5 falhas → corta 60s. 3 retries com backoff exponencial (1s/2s/4s). Timeout 5s.
- Estilo: sem emojis, header `#1e293b`, subjects "Ação — contexto | BMF Lux Brokerage", footer "BMF Lux Brokerage — Marketplace de Bens de Luxo".
- Templates ativos: `sendAppointmentCreatedEmail`, `sendAppointmentConfirmedEmail`, `sendAppointmentCancelledEmail`, `sendMeetingStartedEmail`, `sendMeetingAdvancedEmail`, `sendMeetingReminderEmail`, `sendProposalReceivedEmail`, `sendProposalAcceptedEmail`, `sendProposalRejectedEmail`, `sendProcessStatusChangedEmail`, `sendContractGeneratedEmail`, `sendContractSentEmail`, `sendContractSignedEmail`, `sendContractStatusChangedEmail`, `sendAdvisorInviteEmail`.
- Serviços: `backend/src/aws/ses.service.ts`, `backend/src/features/notifications/notification.service.ts`.
- Remetente: `EMAIL_FROM` (padrão `noreply@bmfbrokerage.com`, definido em `backend/src/aws/email-sender.config.ts`). No SES em **us-east-1** a identidade verificada é o domínio `bmfbrokerage.com`. `mail.bmfbrokerage.com` é o MAIL FROM do SES (recebe os bounces) e não deve ser usado como remetente, como recomenda a AWS. A conta já saiu do sandbox nessa região; em `us-east-2` ela continua em sandbox e não deve ser usada. Região do SES: `SES_REGION` > `AWS_REGION` > `us-east-1`.
- Cópia para a BMF: toda notificação sai com cópia oculta (Bcc) para `EMAIL_COPY_TO`. Ficam sem cópia a recuperação de senha e todos os convites (cliente, consultor, gerente, especialista e assessor), porque o link desses e-mails dá acesso a uma conta. Sem a variável, os e-mails saem sem cópia e o backend avisa no log ao subir. O endereço fica só no ambiente, porque o repositório é público. Só o `NotificationService` envia cópia, com `withEmailCopy()` (`email-sender.config.ts`); um tipo novo com link que dê acesso à conta deve entrar em `TYPES_WITHOUT_COPY`. A cópia conta como um destinatário a mais na cota do SES.
- Links: sempre via `getFrontendUrl()`; links de processo usam `/processes/:id`, que o frontend redireciona para a página de processos do papel logado. Datas em `America/Sao_Paulo`.
- Teste ponta a ponta: `cd backend && npm run email:test -- <destinatario> [--dry-run] [--only=chave] [--out=pasta] [--list]` renderiza e envia todos os templates com dados fictícios pelo SES configurado no ambiente (sem banco).

## 5.3 Calendly (OAuth + webhook)
- OAuth: especialista conecta conta via authorize/callback; tokens ficam associados e protegidos.
- Webhook: eventos de agendamento/cancelamento atualizam `appointments`.
- Serviços: `calendly-integration.service.ts`, `calendly.controller.ts`.

## 5.4 Google Meet/Calendar (+ fallback)
- Em `meetings/start`, o sistema tenta criar evento com link de videoconferência.
- Pode usar fallback por configuração (`Jitsi`/demo) quando necessário.
- Serviço: `backend/src/features/meetings/meetings.service.ts`.

## 5.5 DocuSign
- Contrato é gerado e preparado para sender view (`preview`).
- Envio final dispara ciclo de assinatura.
- Webhook DocuSign sincroniza status de envelope para contrato/processo local.
- Serviços: `providers/docusign/*`.

## 5.6 Google Drive Import
- Lista e baixa arquivos de pasta pública, faz upload para S3 e vincula ao produto correspondente.
- Serviço: `backend/src/features/drive-import/drive-import.service.ts`.

---

## 6) Observações técnicas relevantes (auditoria)

1. O frontend atualmente possui chamadas para endpoints que não existem no `ContractsController` (`GET /contracts`, `GET /contracts/:id`).
2. Há inconsistência de rota de aeronaves no frontend em alguns pontos (`/aircraft` vs `/aircrafts`).
3. O backend usa respostas com formatos diferentes em alguns módulos (`success` e `sucess`), o que exige normalização.
4. Existe acoplamento operacional forte em variáveis de ambiente para integrações (JWT, AWS, DocuSign, Calendly, Google), devendo ser gerenciadas por ambiente.
5. O modelo `CustomerAdvisor` usa `customer_id @unique` — cada cliente tem no máximo um assessor/convite ativo. Convite re-enviado usa `upsert` para substituir o token anterior.
6. O banco Supabase de produção tem drift em relação ao histórico de migrations (colunas adicionadas fora do fluxo Prisma). Usar `prisma db push` para mudanças aditivas em produção.

---

## 7) Referências de código

- Composição de módulos: `backend/src/app.module.ts`
- Bootstrap e middleware globais: `backend/src/main.ts`
- Controllers de domínio: `backend/src/features/**/**.controller.ts`
- DTOs: `backend/src/features/**/dto/*` e `backend/src/auth/dto/*`
- Prisma schema: `backend/prisma/schema.prisma`
