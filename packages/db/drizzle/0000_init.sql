CREATE TABLE "analyses" (
	"id" text PRIMARY KEY NOT NULL,
	"repo_id" text NOT NULL,
	"ref" text,
	"branch" text,
	"sha" text,
	"subfolder" text DEFAULT '' NOT NULL,
	"analyzer_version" text NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"same_as" text,
	"progress" jsonb,
	"coverage" jsonb,
	"stats" jsonb,
	"overview" jsonb,
	"error" text,
	"ip_hash" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "cochanges" (
	"analysis_id" text NOT NULL,
	"file" text NOT NULL,
	"other" text NOT NULL,
	"count" integer NOT NULL,
	"ratio" real NOT NULL
);
--> statement-breakpoint
CREATE TABLE "edges" (
	"analysis_id" text NOT NULL,
	"from_id" text NOT NULL,
	"to_id" text NOT NULL,
	"kind" text NOT NULL,
	"confidence" text NOT NULL,
	"type_only" boolean NOT NULL,
	"reexport" boolean DEFAULT false NOT NULL,
	"file" text NOT NULL,
	"line" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "installations" (
	"id" bigint PRIMARY KEY NOT NULL,
	"account" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "nodes" (
	"analysis_id" text NOT NULL,
	"id" text NOT NULL,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"path" text,
	"line" integer,
	"parent_id" text,
	"exported" boolean,
	"sig_hash" text,
	"body_hash" text,
	"version" text,
	CONSTRAINT "nodes_analysis_id_id_pk" PRIMARY KEY("analysis_id","id")
);
--> statement-breakpoint
CREATE TABLE "reports" (
	"id" text PRIMARY KEY NOT NULL,
	"repo_id" text NOT NULL,
	"analysis_id" text,
	"status" text DEFAULT 'ready' NOT NULL,
	"stage" text,
	"error" text,
	"pr_number" integer,
	"data" jsonb,
	"ai" jsonb,
	"ip_hash" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "repos" (
	"id" text PRIMARY KEY NOT NULL,
	"slug" text NOT NULL,
	"owner" text NOT NULL,
	"name" text NOT NULL,
	"source" text DEFAULT 'github' NOT NULL,
	"is_private" boolean DEFAULT false NOT NULL,
	"installation_id" bigint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "repos_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"id_hash" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"token" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "user_repos" (
	"user_id" text NOT NULL,
	"repo_id" text NOT NULL,
	"ai_enabled" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_repos_user_id_repo_id_pk" PRIMARY KEY("user_id","repo_id")
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" text PRIMARY KEY NOT NULL,
	"github_id" bigint NOT NULL,
	"login" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_github_id_unique" UNIQUE("github_id")
);
--> statement-breakpoint
ALTER TABLE "analyses" ADD CONSTRAINT "analyses_repo_id_repos_id_fk" FOREIGN KEY ("repo_id") REFERENCES "public"."repos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cochanges" ADD CONSTRAINT "cochanges_analysis_id_analyses_id_fk" FOREIGN KEY ("analysis_id") REFERENCES "public"."analyses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "edges" ADD CONSTRAINT "edges_analysis_id_analyses_id_fk" FOREIGN KEY ("analysis_id") REFERENCES "public"."analyses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "nodes" ADD CONSTRAINT "nodes_analysis_id_analyses_id_fk" FOREIGN KEY ("analysis_id") REFERENCES "public"."analyses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reports" ADD CONSTRAINT "reports_repo_id_repos_id_fk" FOREIGN KEY ("repo_id") REFERENCES "public"."repos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reports" ADD CONSTRAINT "reports_analysis_id_analyses_id_fk" FOREIGN KEY ("analysis_id") REFERENCES "public"."analyses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_repos" ADD CONSTRAINT "user_repos_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_repos" ADD CONSTRAINT "user_repos_repo_id_repos_id_fk" FOREIGN KEY ("repo_id") REFERENCES "public"."repos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "analyses_cache" ON "analyses" USING btree ("repo_id","sha","subfolder");--> statement-breakpoint
CREATE INDEX "analyses_ip" ON "analyses" USING btree ("ip_hash","created_at");--> statement-breakpoint
CREATE INDEX "cochanges_analysis" ON "cochanges" USING btree ("analysis_id");--> statement-breakpoint
CREATE INDEX "edges_analysis" ON "edges" USING btree ("analysis_id");--> statement-breakpoint
CREATE INDEX "reports_analysis" ON "reports" USING btree ("analysis_id");