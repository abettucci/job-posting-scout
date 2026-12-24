terraform {
  required_providers {
    aws = { source = "hashicorp/aws", version = "~> 5.0" }
  }
}

provider "aws" {
  region = var.aws_region
}

# ─────────────────────────────────────────────────────────────────────────────
# Variables (populated from TF_VAR_* GitHub Secrets)
# ─────────────────────────────────────────────────────────────────────────────

variable "aws_region" { default = "us-east-1" }
variable "aws_account_id" { sensitive = true }
variable "project_name" { default = "linkedin-job-scout" }
variable "environment" { default = "prod" }
variable "image_tag" { default = "latest" }
variable "frontend_url" {}
variable "linkedin_source_enabled" {
  description = "Temporarily enable the LinkedIn scraper and session UI. Keep false to use ATS and aggregator sources only."
  type        = bool
  default     = false
}
# Webhook validation token — needed as env var on every bot request, low-risk as env var
variable "telegram_webhook_secret" { sensitive = true }

# Static application credentials arrive from GitHub Actions Secrets as TF_VAR_*.
# LinkedIn session cookies remain in Secrets Manager because the app updates them at runtime.
variable "telegram_bot_token" {
  type      = string
  sensitive = true
}

variable "jwt_secret" {
  type      = string
  sensitive = true
}

variable "signup_enabled" {
  description = "Allow public account creation (POST /auth/signup). Keep false for a single-user deployment."
  type        = bool
  default     = false
}

variable "gemini_api_key" {
  type      = string
  sensitive = true
  default   = ""
}

variable "groq_api_key" {
  type      = string
  sensitive = true
  default   = ""
}

variable "openrouter_api_key" {
  type      = string
  sensitive = true
  default   = ""
}

variable "anthropic_api_key" {
  type      = string
  sensitive = true
  default   = ""
}

variable "gemini_free_tier_confirmed" {
  description = "Set true only if the Gemini API project/key is confirmed to use a non-billable free tier."
  type        = bool
  default     = false
}

variable "ai_paid_daily_budget_usd" {
  description = "Maximum aggregate daily paid-model spend reserved by the app, in USD (UTC day)."
  type        = number
  default     = 0.00  # free providers only; set above 0 to allow paid fallbacks
  validation {
    condition     = var.ai_paid_daily_budget_usd >= 0 && var.ai_paid_daily_budget_usd <= 100
    error_message = "ai_paid_daily_budget_usd must be between 0 and 100 USD."
  }
}

variable "omniroute_base_url" {
  type      = string
  sensitive = true
  default   = ""
}

variable "omniroute_api_key" {
  type      = string
  sensitive = true
  default   = ""
}

variable "omniroute_model" {
  type      = string
  sensitive = true
  default   = "auto"
}

variable "linkedin_email" {
  type      = string
  sensitive = true
  default   = ""
}

variable "linkedin_password" {
  type      = string
  sensitive = true
  default   = ""
}

variable "waweb_sidecar_url" {
  type      = string
  sensitive = true
  default   = ""
}

variable "waweb_shared_secret" {
  type      = string
  sensitive = true
  default   = ""
}

locals {
  prefix   = "${var.project_name}-${var.environment}"
  ecr_base = "${var.aws_account_id}.dkr.ecr.${var.aws_region}.amazonaws.com/${var.project_name}"
}

# ─────────────────────────────────────────────────────────────────────────────
# DynamoDB Tables
# ─────────────────────────────────────────────────────────────────────────────

resource "aws_dynamodb_table" "users" {
  name         = "${local.prefix}-users"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "user_id"
  attribute {
    name = "user_id"
    type = "S"
  }
  attribute {
    name = "email"
    type = "S"
  }
  global_secondary_index {
    name            = "email-index"
    hash_key        = "email"
    projection_type = "ALL"
  }
}

resource "aws_dynamodb_table" "searches" {
  name         = "${local.prefix}-searches"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "user_id"
  range_key    = "search_id"
  attribute {
    name = "user_id"
    type = "S"
  }
  attribute {
    name = "search_id"
    type = "S"
  }
}

resource "aws_dynamodb_table" "profiles" {
  name         = "${local.prefix}-profiles"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "user_id"
  attribute {
    name = "user_id"
    type = "S"
  }
}

resource "aws_dynamodb_table" "jobs" {
  name         = "${local.prefix}-jobs"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "user_id"
  range_key    = "job_id"
  attribute {
    name = "user_id"
    type = "S"
  }
  attribute {
    name = "job_id"
    type = "S"
  }
  # The primary range key is a stable, source-prefixed job id, which is useful
  # for de-duplication but has no chronological meaning. The UI queue needs a
  # user-scoped, newest-first query instead of fetching an arbitrary slice of
  # job ids and sorting it after the fact.
  attribute {
    name = "timestamp"
    type = "S"
  }
  global_secondary_index {
    name            = "user-timestamp-index"
    hash_key        = "user_id"
    range_key       = "timestamp"
    projection_type = "ALL"
  }
  ttl {
    attribute_name = "ttl"
    enabled        = true
  }
}

resource "aws_dynamodb_table" "telegram_codes" {
  name         = "${local.prefix}-telegram-codes"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "code"
  attribute {
    name = "code"
    type = "S"
  }
  ttl {
    attribute_name = "ttl"
    enabled        = true
  }
}

resource "aws_dynamodb_table" "company_size_cache" {
  name         = "${local.prefix}-company-size-cache"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "company_key"
  attribute {
    name = "company_key"
    type = "S"
  }
  ttl {
    attribute_name = "ttl"
    enabled        = true
  }
}

resource "aws_dynamodb_table" "interviews" {
  name         = "${local.prefix}-interviews"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "user_id"
  range_key    = "interview_id"
  attribute {
    name = "user_id"
    type = "S"
  }
  attribute {
    name = "interview_id"
    type = "S"
  }
}

resource "aws_dynamodb_table" "resumes" {
  name         = "${local.prefix}-resumes"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "user_id"
  attribute {
    name = "user_id"
    type = "S"
  }
}

resource "aws_dynamodb_table" "cv_history" {
  name         = "${local.prefix}-cv-history"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "user_id"
  range_key    = "created_at"
  attribute {
    name = "user_id"
    type = "S"
  }
  attribute {
    name = "created_at"
    type = "S"
  }
  # Stored career material is useful for an active application cycle, while
  # still being intentionally short-lived. DynamoDB TTL is asynchronous, so
  # entries remain for at least this 90-day window and may persist a little
  # longer before the service removes them.
  ttl {
    attribute_name = "ttl"
    enabled        = true
  }
}

# Unfinished or failed CV/cover-letter attempts, so a person can resume the job
# description and generated text after an AI provider failure. Drafts are
# user-scoped and expire after 90 days unless the person keeps working on them.
resource "aws_dynamodb_table" "resume_drafts" {
  name         = "${local.prefix}-resume-drafts"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "user_id"
  range_key    = "draft_id"
  attribute {
    name = "user_id"
    type = "S"
  }
  attribute {
    name = "draft_id"
    type = "S"
  }
  ttl {
    attribute_name = "ttl"
    enabled        = true
  }
}

# One compact, user-scoped record per completed scraper invocation. This keeps
# source health visible in the product without asking the person to inspect
# CloudWatch, and expires automatically after an active search cycle.
resource "aws_dynamodb_table" "scrape_runs" {
  name         = "${local.prefix}-scrape-runs"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "user_id"
  range_key    = "run_id"
  attribute {
    name = "user_id"
    type = "S"
  }
  attribute {
    name = "run_id"
    type = "S"
  }
  ttl {
    attribute_name = "ttl"
    enabled        = true
  }
}

# Global daily spend guard for paid AI fallbacks. Stores only UTC date and
# aggregate micro-dollar counters; prompts and personal data are never stored.
resource "aws_dynamodb_table" "ai_usage" {
  name         = "${local.prefix}-ai-usage"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "day"
  attribute {
    name = "day"
    type = "S"
  }
  ttl {
    attribute_name = "ttl"
    enabled        = true
  }
}

# ─────────────────────────────────────────────────────────────────────────────
# IAM
# ─────────────────────────────────────────────────────────────────────────────

resource "aws_iam_role" "lambda_exec" {
  name = "${local.prefix}-lambda-role"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "lambda.amazonaws.com" }
      Action    = "sts:AssumeRole"
    }]
  })
}

resource "aws_iam_role_policy" "app_policy" {
  name = "app-policy"
  role = aws_iam_role.lambda_exec.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect = "Allow"
        Action = [
          "dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem",
          "dynamodb:DeleteItem", "dynamodb:Query", "dynamodb:Scan", "dynamodb:BatchWriteItem"
        ]
        Resource = [
          aws_dynamodb_table.users.arn,
          "${aws_dynamodb_table.users.arn}/index/*",
          aws_dynamodb_table.searches.arn,
          aws_dynamodb_table.profiles.arn,
          aws_dynamodb_table.jobs.arn,
          # Querying a global secondary index requires the index ARN as well as
          # the table ARN. The Jobs queue uses this index for newest-first
          # pagination and the scraper uses it to deduplicate saved postings.
          "${aws_dynamodb_table.jobs.arn}/index/*",
          aws_dynamodb_table.telegram_codes.arn,
          aws_dynamodb_table.interviews.arn,
          aws_dynamodb_table.resumes.arn,
          aws_dynamodb_table.resume_drafts.arn,
          aws_dynamodb_table.cv_history.arn,
          aws_dynamodb_table.company_size_cache.arn,
          aws_dynamodb_table.scrape_runs.arn,
          aws_dynamodb_table.ai_usage.arn,
        ]
      },
      {
        # The Telegram bot starts tailoring/cover-letter jobs on the API Lambda asynchronously.
        Effect   = "Allow"
        Action   = ["lambda:InvokeFunction"]
        Resource = [aws_lambda_function.api.arn]
      },
      {
        # Only the mutable LinkedIn session cookie remains in Secrets Manager.
        Effect   = "Allow"
        Action   = ["secretsmanager:GetSecretValue", "secretsmanager:PutSecretValue", "secretsmanager:CreateSecret"]
        Resource = "arn:aws:secretsmanager:${var.aws_region}:${var.aws_account_id}:secret:${var.project_name}/linkedin-cookies*"
      },
      {
        # API Lambda invokes scraper Lambda asynchronously on /scraper/run
        Effect   = "Allow"
        Action   = ["lambda:InvokeFunction"]
        Resource = aws_lambda_function.scraper.arn
      },
      {
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "*"
      }
    ]
  })
}

# ─────────────────────────────────────────────────────────────────────────────
# Lambda Functions
# ─────────────────────────────────────────────────────────────────────────────

resource "aws_lambda_function" "api" {
  description   = "Public REST API (FastAPI) — auth, profile, searches, jobs, interviews, resume/tailoring, and manual scraper triggers for the frontend"
  function_name = "${local.prefix}-api"
  role          = aws_iam_role.lambda_exec.arn
  package_type  = "Image"
  image_uri     = "${local.ecr_base}-api:${var.image_tag}"
  timeout       = 30
  memory_size   = 512
  environment {
    variables = {
      ENVIRONMENT                = var.environment
      FRONTEND_URL               = var.frontend_url
      JWT_SECRET                 = var.jwt_secret
      SIGNUP_ENABLED             = tostring(var.signup_enabled)
      GEMINI_API_KEY             = var.gemini_api_key
      GROQ_API_KEY               = var.groq_api_key
      OPENROUTER_API_KEY         = var.openrouter_api_key
      ANTHROPIC_API_KEY          = var.anthropic_api_key
      AI_USAGE_TABLE             = aws_dynamodb_table.ai_usage.name
      AI_PAID_DAILY_BUDGET_USD   = tostring(var.ai_paid_daily_budget_usd)
      GEMINI_FREE_TIER_CONFIRMED = tostring(var.gemini_free_tier_confirmed)
      OMNIROUTE_BASE_URL         = var.omniroute_base_url
      OMNIROUTE_API_KEY          = var.omniroute_api_key
      OMNIROUTE_MODEL            = var.omniroute_model
      SCRAPER_FUNCTION_NAME      = aws_lambda_function.scraper.function_name
      TELEGRAM_BOT_TOKEN         = var.telegram_bot_token
      ENABLE_LINKEDIN_SOURCE     = tostring(var.linkedin_source_enabled)
      USERS_TABLE                = aws_dynamodb_table.users.name
      SEARCHES_TABLE             = aws_dynamodb_table.searches.name
      PROFILES_TABLE             = aws_dynamodb_table.profiles.name
      JOBS_TABLE                 = aws_dynamodb_table.jobs.name
      TELEGRAM_CODES_TABLE       = aws_dynamodb_table.telegram_codes.name
      INTERVIEWS_TABLE           = aws_dynamodb_table.interviews.name
      RESUMES_TABLE              = aws_dynamodb_table.resumes.name
      CV_HISTORY_TABLE           = aws_dynamodb_table.cv_history.name
      RESUME_DRAFTS_TABLE        = aws_dynamodb_table.resume_drafts.name
      SCRAPE_RUNS_TABLE          = aws_dynamodb_table.scrape_runs.name
    }
  }
}

resource "aws_lambda_function" "scraper" {
  description   = "Scheduled job scraper — public ATS/aggregator providers with optional LinkedIn support, scores new postings with the AI provider cascade and notifies via Telegram"
  function_name = "${local.prefix}-scraper"
  role          = aws_iam_role.lambda_exec.arn
  package_type  = "Image"
  image_uri     = "${local.ecr_base}-scraper:${var.image_tag}"
  timeout       = 600
  memory_size   = 2048
  environment {
    variables = {
      ENVIRONMENT                = var.environment
      TELEGRAM_BOT_TOKEN         = var.telegram_bot_token
      WAWEB_SIDECAR_URL          = var.waweb_sidecar_url
      WAWEB_SHARED_SECRET        = var.waweb_shared_secret
      GEMINI_API_KEY             = var.gemini_api_key
      GROQ_API_KEY               = var.groq_api_key
      OPENROUTER_API_KEY         = var.openrouter_api_key
      ANTHROPIC_API_KEY          = var.anthropic_api_key
      AI_USAGE_TABLE             = aws_dynamodb_table.ai_usage.name
      AI_PAID_DAILY_BUDGET_USD   = tostring(var.ai_paid_daily_budget_usd)
      GEMINI_FREE_TIER_CONFIRMED = tostring(var.gemini_free_tier_confirmed)
      OMNIROUTE_BASE_URL         = var.omniroute_base_url
      OMNIROUTE_API_KEY          = var.omniroute_api_key
      OMNIROUTE_MODEL            = var.omniroute_model
      ENABLE_LINKEDIN_SOURCE     = tostring(var.linkedin_source_enabled)
      USERS_TABLE                = aws_dynamodb_table.users.name
      SEARCHES_TABLE             = aws_dynamodb_table.searches.name
      PROFILES_TABLE             = aws_dynamodb_table.profiles.name
      JOBS_TABLE                 = aws_dynamodb_table.jobs.name
      TELEGRAM_CODES_TABLE       = aws_dynamodb_table.telegram_codes.name
      RESUMES_TABLE              = aws_dynamodb_table.resumes.name
      COMPANY_SIZE_CACHE_TABLE   = aws_dynamodb_table.company_size_cache.name
      SCRAPE_RUNS_TABLE          = aws_dynamodb_table.scrape_runs.name
      MAX_SCORER_CALLS_PER_RUN   = "150"
    }
  }
}

resource "aws_lambda_function" "telegram_bot" {
  description   = "Telegram webhook handler — processes bot commands and links a Telegram chat to a user account"
  function_name = "${local.prefix}-telegram-bot"
  role          = aws_iam_role.lambda_exec.arn
  package_type  = "Image"
  image_uri     = "${local.ecr_base}-telegram-bot:${var.image_tag}"
  timeout       = 15
  memory_size   = 256
  environment {
    variables = {
      ENVIRONMENT             = var.environment
      TELEGRAM_BOT_TOKEN      = var.telegram_bot_token
      USERS_TABLE             = aws_dynamodb_table.users.name
      SEARCHES_TABLE          = aws_dynamodb_table.searches.name
      PROFILES_TABLE          = aws_dynamodb_table.profiles.name
      JOBS_TABLE              = aws_dynamodb_table.jobs.name
      TELEGRAM_CODES_TABLE    = aws_dynamodb_table.telegram_codes.name
      TELEGRAM_WEBHOOK_SECRET = var.telegram_webhook_secret
      API_FUNCTION_NAME       = aws_lambda_function.api.function_name
    }
  }
}

# ─────────────────────────────────────────────────────────────────────────────
# API Gateway HTTP API
# ─────────────────────────────────────────────────────────────────────────────

resource "aws_apigatewayv2_api" "main" {
  name          = "${local.prefix}-api"
  protocol_type = "HTTP"
  cors_configuration {
    allow_origins = ["*"]
    allow_methods = ["GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS"]
    allow_headers = ["Authorization", "Content-Type"]
    max_age       = 300
  }
}

resource "aws_apigatewayv2_stage" "default" {
  api_id      = aws_apigatewayv2_api.main.id
  name        = "$default"
  auto_deploy = true
}

resource "aws_apigatewayv2_integration" "api" {
  api_id                 = aws_apigatewayv2_api.main.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.api.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "api_proxy" {
  api_id    = aws_apigatewayv2_api.main.id
  route_key = "ANY /{proxy+}"
  target    = "integrations/${aws_apigatewayv2_integration.api.id}"
}

resource "aws_apigatewayv2_integration" "telegram_bot" {
  api_id                 = aws_apigatewayv2_api.main.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.telegram_bot.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "telegram_webhook" {
  api_id    = aws_apigatewayv2_api.main.id
  route_key = "POST /webhook/telegram"
  target    = "integrations/${aws_apigatewayv2_integration.telegram_bot.id}"
}

resource "aws_lambda_permission" "api_gw_api" {
  statement_id  = "AllowAPIGatewayInvokeApi"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.api.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.main.execution_arn}/*/*"
}

resource "aws_lambda_permission" "api_gw_bot" {
  statement_id  = "AllowAPIGatewayInvokeBot"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.telegram_bot.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.main.execution_arn}/*/*"
}

# ─────────────────────────────────────────────────────────────────────────────
# EventBridge (4x/day, Mon–Fri)
# ─────────────────────────────────────────────────────────────────────────────

resource "aws_cloudwatch_event_rule" "scraper_schedule" {
  name                = "${local.prefix}-scraper-schedule"
  schedule_expression = "cron(0 12,16,20,23 ? * MON-FRI *)"
}

resource "aws_cloudwatch_event_target" "scraper" {
  rule      = aws_cloudwatch_event_rule.scraper_schedule.name
  target_id = "scraper-lambda"
  arn       = aws_lambda_function.scraper.arn
}

resource "aws_lambda_permission" "eventbridge_scraper" {
  statement_id  = "AllowEventBridgeInvokeScraper"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.scraper.function_name
  principal     = "events.amazonaws.com"
  source_arn    = aws_cloudwatch_event_rule.scraper_schedule.arn
}

# ─────────────────────────────────────────────────────────────────────────────
# CloudWatch Log Groups
# ─────────────────────────────────────────────────────────────────────────────

resource "aws_cloudwatch_log_group" "api" {
  name              = "/aws/lambda/${aws_lambda_function.api.function_name}"
  retention_in_days = 14
}

resource "aws_cloudwatch_log_group" "scraper" {
  name              = "/aws/lambda/${aws_lambda_function.scraper.function_name}"
  retention_in_days = 14
}

resource "aws_cloudwatch_log_group" "telegram_bot" {
  name              = "/aws/lambda/${aws_lambda_function.telegram_bot.function_name}"
  retention_in_days = 14
}

# ─────────────────────────────────────────────────────────────────────────────
# Outputs
# ─────────────────────────────────────────────────────────────────────────────

output "api_url" {
  value       = aws_apigatewayv2_api.main.api_endpoint
  description = "Set as NEXT_PUBLIC_API_URL in Vercel"
}

output "telegram_webhook_url" {
  value       = "${aws_apigatewayv2_api.main.api_endpoint}/webhook/telegram"
  description = "Registered automatically with Telegram by the workflow"
}
