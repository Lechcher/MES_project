import { describe, expect, test } from "bun:test";
import {
	assertConfig,
	ConfigurationError,
	loadConfig,
	redactMailUrl,
} from "./config";

describe("loadConfig", () => {
	test("reports every missing required value together", () => {
		expect(() => loadConfig({ NODE_ENV: "production" })).toThrow(
			ConfigurationError,
		);

		try {
			loadConfig({ NODE_ENV: "production" });
		} catch (error) {
			const failure = error as ConfigurationError;
			expect(failure.missing).toContain("BETTER_AUTH_SECRET");
			expect(failure.missing).toContain("BETTER_AUTH_URL");
			expect(failure.message).toContain("BETTER_AUTH_SECRET");
			expect(failure.message).toContain(".env.example");
		}
	});

	test("accepts a fully configured environment", () => {
		const config = loadConfig({
			NODE_ENV: "production",
			BETTER_AUTH_SECRET: "test-only-secret-0123456789abcdef",
			BETTER_AUTH_URL: "https://mes.example.com",
			MES_DATABASE_URL: "postgres://mes:secret@db.example.com:5432/mes",
			MES_API_PORT: "8080",
		});

		expect(config.isProduction).toBe(true);
		expect(config.authSecret).toBe("test-only-secret-0123456789abcdef");
		expect(config.authUrl).toBe("https://mes.example.com");
		expect(config.databaseUrl).toBe(
			"postgres://mes:secret@db.example.com:5432/mes",
		);
		expect(config.port).toBe(8080);
	});

	test("rejects a repeated-character or repeated-pattern auth secret in production", () => {
		const weakSecrets = [
			"a".repeat(32),
			"1".repeat(48),
			"abc".repeat(11),
			"01234567".repeat(4),
		];
		for (const secret of weakSecrets) {
			let message = "";
			try {
				loadConfig({
					NODE_ENV: "production",
					BETTER_AUTH_SECRET: secret,
					BETTER_AUTH_URL: "https://mes.example.com",
					MES_DATABASE_URL: "postgres://mes:secret@db.example.com:5432/mes",
				});
			} catch (error) {
				message = error instanceof Error ? error.message : String(error);
				expect(error).toBeInstanceOf(ConfigurationError);
			}
			expect(message).toContain("BETTER_AUTH_SECRET");
			expect(message).toContain("repeated");
			// The secret value itself is never echoed into the failure.
			expect(message).not.toContain(secret);
		}
	});

	test("rejects trivial placeholder auth secrets in production", () => {
		for (const secret of [
			"0123456789abcdef0123456789abcdef",
			"12345678901234567890123456789012",
			"passwordpasswordpasswordpassword",
		]) {
			expect(() =>
				loadConfig({
					NODE_ENV: "production",
					BETTER_AUTH_SECRET: secret,
					BETTER_AUTH_URL: "https://mes.example.com",
					MES_DATABASE_URL: "postgres://mes:secret@db.example.com:5432/mes",
				}),
			).toThrow(/BETTER_AUTH_SECRET/);
		}
	});

	test("does not apply the production secret-strength rules outside production", () => {
		const config = loadConfig({
			NODE_ENV: "development",
			BETTER_AUTH_SECRET: "a".repeat(32),
			BETTER_AUTH_URL: "http://localhost:3001",
		});
		expect(config.authSecret).toBe("a".repeat(32));
	});

	test("relaxes secret requirements in the test environment", () => {
		const config = loadConfig({ NODE_ENV: "test" });
		expect(config.isTest).toBe(true);
		expect(config.authSecret.length).toBeGreaterThan(0);
	});

	test("defaults optional values", () => {
		const config = loadConfig({
			NODE_ENV: "development",
			BETTER_AUTH_SECRET: "s",
			BETTER_AUTH_URL: "http://localhost:3001",
		});
		expect(config.port).toBe(3001);
		expect(config.databaseUrl).toBe("postgres://mes:mes@localhost:5432/mes");
		expect(config.exportDir).toBe("./data/exports");
		expect(config.webOrigin).toBe("http://localhost:3000");
		expect(config.smtpUrl).toBeNull();
		expect(config.resetEmailFrom).toBe("no-reply@mes.local");
		// The inbound Telegram bot stays inert until it is explicitly enabled.
		expect(config.telegramBotEnabled).toBe(false);
		expect(config.telegramBotToken).toBe("");
		expect(config.telegramAiBaseUrl).toBe("");
		expect(config.telegramAiApiKey).toBe("");
		expect(config.telegramAiDefaultModel).toBe("");
		expect(config.telegramAiMonthlyQuota).toBe(100);
		expect(config.telegramLinkCodeTtlMinutes).toBe(10);
	});

	test("reads the Telegram bot group from the environment", () => {
		const config = loadConfig({
			NODE_ENV: "development",
			BETTER_AUTH_SECRET: "s",
			BETTER_AUTH_URL: "http://localhost:3001",
			TELEGRAM_BOT_ENABLED: "true",
			TELEGRAM_BOT_TOKEN: "12345:token",
			TELEGRAM_AI_BASE_URL: "https://gateway.example.com/v1",
			TELEGRAM_AI_API_KEY: "sk-key",
			TELEGRAM_AI_MODEL: "gpt-4o-mini",
			TELEGRAM_AI_MONTHLY_QUOTA: "50",
			TELEGRAM_LINK_CODE_TTL_MINUTES: "5",
		});
		expect(config.telegramBotEnabled).toBe(true);
		expect(config.telegramBotToken).toBe("12345:token");
		expect(config.telegramAiBaseUrl).toBe("https://gateway.example.com/v1");
		expect(config.telegramAiApiKey).toBe("sk-key");
		expect(config.telegramAiDefaultModel).toBe("gpt-4o-mini");
		expect(config.telegramAiMonthlyQuota).toBe(50);
		expect(config.telegramLinkCodeTtlMinutes).toBe(5);
	});

	test("rejects a non-positive or non-integer Telegram limit", () => {
		for (const name of [
			"TELEGRAM_AI_MONTHLY_QUOTA",
			"TELEGRAM_LINK_CODE_TTL_MINUTES",
		]) {
			expect(() =>
				loadConfig({
					NODE_ENV: "development",
					BETTER_AUTH_SECRET: "s",
					BETTER_AUTH_URL: "http://localhost:3001",
					[name]: "0",
				}),
			).toThrow(name);
			expect(() =>
				loadConfig({
					NODE_ENV: "development",
					BETTER_AUTH_SECRET: "s",
					BETTER_AUTH_URL: "http://localhost:3001",
					[name]: "1.5",
				}),
			).toThrow(name);
		}
	});

	test("reads the Telegram session-encryption key from the environment", () => {
		const config = loadConfig({
			NODE_ENV: "development",
			BETTER_AUTH_SECRET: "s",
			BETTER_AUTH_URL: "http://localhost:3001",
			TELEGRAM_ENCRYPTION_KEY:
				"0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
		});
		expect(config.telegramEncryptionKey).toBe(
			"0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
		);
	});

	test("leaves the Telegram encryption key unset by default", () => {
		const config = loadConfig({
			NODE_ENV: "development",
			BETTER_AUTH_SECRET: "s",
			BETTER_AUTH_URL: "http://localhost:3001",
		});
		// Linking stays disabled by refusal at store time, not by boot failure.
		expect(config.telegramEncryptionKey).toBeNull();
	});

	test("rejects a malformed Telegram encryption key without echoing it", () => {
		const malformed = "not-a-real-key-0123456789abcdef";
		try {
			loadConfig({
				NODE_ENV: "development",
				BETTER_AUTH_SECRET: "s",
				BETTER_AUTH_URL: "http://localhost:3001",
				TELEGRAM_ENCRYPTION_KEY: malformed,
			});
			throw new Error("expected a ConfigurationError");
		} catch (error) {
			const failure = error as ConfigurationError;
			expect(failure).toBeInstanceOf(ConfigurationError);
			expect(failure.missing).toContain("TELEGRAM_ENCRYPTION_KEY");
			expect(failure.message).toContain("TELEGRAM_ENCRYPTION_KEY");
			// The key material is never echoed into the failure message.
			expect(failure.message).not.toContain(malformed);
		}
	});

	test("records a configured mail sender", () => {
		const config = loadConfig({
			NODE_ENV: "development",
			BETTER_AUTH_SECRET: "s",
			BETTER_AUTH_URL: "http://localhost:3001",
			MES_SMTP_URL: "smtp://localhost:1025",
		});
		expect(config.smtpUrl).toBe("smtp://localhost:1025");
	});

	test("rejects an invalid port", () => {
		expect(() =>
			loadConfig({ NODE_ENV: "test", MES_API_PORT: "not-a-port" }),
		).toThrow(ConfigurationError);
	});

	test("rejects an unknown environment", () => {
		expect(() => loadConfig({ NODE_ENV: "staging" })).toThrow(
			ConfigurationError,
		);
	});
});

describe("mail endpoint validation", () => {
	const ZOHO_TLS =
		"smtps://lechcher@zohomail.com:app-password@smtp.zoho.com:465";
	const ZOHO_STARTTLS =
		"smtp://lechcher@zohomail.com:app-password@smtp.zoho.com:587";
	const LOCAL = "smtp://localhost:1025";

	test("accepts an implicit-TLS endpoint with credentials", () => {
		const config = loadConfig({ NODE_ENV: "test", MES_SMTP_URL: ZOHO_TLS });

		expect(config.mailEndpoint).toEqual({
			url: ZOHO_TLS,
			scheme: "smtps",
			host: "smtp.zoho.com",
			port: 465,
			secure: true,
			hasCredentials: true,
		});
	});

	test("accepts a STARTTLS endpoint with credentials", () => {
		const endpoint = loadConfig({
			NODE_ENV: "test",
			MES_SMTP_URL: ZOHO_STARTTLS,
		}).mailEndpoint;

		expect(endpoint?.scheme).toBe("smtp");
		expect(endpoint?.port).toBe(587);
		expect(endpoint?.secure).toBe(false);
		expect(endpoint?.hasCredentials).toBe(true);
	});

	test("accepts a local unauthenticated endpoint", () => {
		const endpoint = loadConfig({
			NODE_ENV: "test",
			MES_SMTP_URL: LOCAL,
		}).mailEndpoint;

		expect(endpoint?.host).toBe("localhost");
		expect(endpoint?.port).toBe(1025);
		expect(endpoint?.secure).toBe(false);
		expect(endpoint?.hasCredentials).toBe(false);
	});

	test("defaults the port from the scheme", () => {
		expect(
			loadConfig({ NODE_ENV: "test", MES_SMTP_URL: "smtp://mail.host" })
				.mailEndpoint?.port,
		).toBe(587);
		expect(
			loadConfig({ NODE_ENV: "test", MES_SMTP_URL: "smtps://mail.host" })
				.mailEndpoint?.port,
		).toBe(465);
	});

	test("treats port 465 as secure even on the smtp scheme", () => {
		expect(
			loadConfig({ NODE_ENV: "test", MES_SMTP_URL: "smtp://mail.host:465" })
				.mailEndpoint?.secure,
		).toBe(true);
	});

	test("is null when no endpoint is configured", () => {
		expect(loadConfig({ NODE_ENV: "test" }).mailEndpoint).toBeNull();
		expect(
			loadConfig({ NODE_ENV: "test", MES_SMTP_URL: "   " }).mailEndpoint,
		).toBeNull();
	});

	test("rejects an unsupported scheme", () => {
		expect(() =>
			loadConfig({ NODE_ENV: "test", MES_SMTP_URL: "http://mail.host:465" }),
		).toThrow(/smtp:\/\/ or smtps:\/\//);
	});

	test("rejects a missing host", () => {
		expect(() =>
			loadConfig({ NODE_ENV: "test", MES_SMTP_URL: "smtp://:465" }),
		).toThrow(ConfigurationError);
	});

	test("rejects a nonsense value", () => {
		expect(() =>
			loadConfig({ NODE_ENV: "test", MES_SMTP_URL: "not a mail url" }),
		).toThrow(/must be a connection URL/);
	});

	test("rejects an out-of-range port", () => {
		for (const value of ["smtp://mail.host:0", "smtp://mail.host:99999"]) {
			expect(() =>
				loadConfig({ NODE_ENV: "test", MES_SMTP_URL: value }),
			).toThrow(ConfigurationError);
		}
	});

	test("rejects a username without a password, and the reverse", () => {
		expect(() =>
			loadConfig({ NODE_ENV: "test", MES_SMTP_URL: "smtp://user@mail.host" }),
		).toThrow(/username without a password/);
		expect(() =>
			loadConfig({
				NODE_ENV: "test",
				MES_SMTP_URL: "smtp://:secret@mail.host",
			}),
		).toThrow(ConfigurationError);
	});

	test("never echoes the credential in a validation failure", () => {
		const secrets = [
			// Invalid scheme, but the credential is still in the value.
			"http://user:sup3r-s3cret@mail.host:465",
			// Invalid port, credential present.
			"smtp://user:sup3r-s3cret@mail.host:99999",
			// Username without password.
			"smtp://sup3r-s3cret@mail.host",
		];

		for (const value of secrets) {
			let message = "";
			try {
				loadConfig({ NODE_ENV: "test", MES_SMTP_URL: value });
			} catch (error) {
				message = error instanceof Error ? error.message : String(error);
			}
			expect(message).not.toContain("sup3r-s3cret");
		}
	});

	test("redacts the credential when a mail URL is shown", () => {
		expect(redactMailUrl(ZOHO_TLS)).toBe("smtps://***:***@smtp.zoho.com:465");
		expect(redactMailUrl(LOCAL)).toBe(LOCAL);
	});
});

describe("run-log configuration", () => {
	test("applies the documented defaults", () => {
		const config = loadConfig({ NODE_ENV: "test" });
		expect(config.logDir).toBe("./data/logs");
		expect(config.logLevel).toBe("info");
		expect(config.logFileName).toBe("mes-backend.log");
		expect(config.logMaxBytes).toBe(5 * 1024 * 1024);
		expect(config.logKeepFiles).toBe(3);
	});

	test("reads a configured log group from the environment", () => {
		const config = loadConfig({
			NODE_ENV: "test",
			MES_LOG_DIR: "/tmp/mes-logs",
			MES_LOG_LEVEL: "DEBUG",
			MES_LOG_FILE: "api.log",
			MES_LOG_MAX_BYTES: "1024",
			MES_LOG_KEEP_FILES: "7",
		});
		expect(config.logDir).toBe("/tmp/mes-logs");
		expect(config.logLevel).toBe("debug");
		expect(config.logFileName).toBe("api.log");
		expect(config.logMaxBytes).toBe(1024);
		expect(config.logKeepFiles).toBe(7);
	});

	test("rejects a level outside the four accepted values", () => {
		for (const value of ["verbose", "trace", "warning", "INFO!"]) {
			expect(() =>
				loadConfig({ NODE_ENV: "test", MES_LOG_LEVEL: value }),
			).toThrow(ConfigurationError);
		}
		try {
			loadConfig({ NODE_ENV: "test", MES_LOG_LEVEL: "verbose" });
		} catch (error) {
			const failure = error as ConfigurationError;
			expect(failure.missing).toContain("MES_LOG_LEVEL");
			expect(failure.message).toContain("MES_LOG_LEVEL");
		}
	});

	test("rejects a non-integer or non-positive byte count and retained count", () => {
		for (const name of ["MES_LOG_MAX_BYTES", "MES_LOG_KEEP_FILES"]) {
			for (const value of ["0", "-1", "1.5", "five-megabytes"]) {
				expect(() => loadConfig({ NODE_ENV: "test", [name]: value })).toThrow(
					ConfigurationError,
				);
			}
		}
	});

	test("accepts a blank byte count as the default", () => {
		const config = loadConfig({ NODE_ENV: "test", MES_LOG_MAX_BYTES: "  " });
		expect(config.logMaxBytes).toBe(5 * 1024 * 1024);
	});
});

describe("assertConfig", () => {
	test("refuses to start in production with the development secret", () => {
		const config = loadConfig({ NODE_ENV: "test" });
		expect(() =>
			assertConfig({ ...config, env: "production", isProduction: true }),
		).toThrow(ConfigurationError);
	});

	test("allows a development environment", () => {
		const config = loadConfig({
			NODE_ENV: "development",
			BETTER_AUTH_SECRET: "a-development-secret",
			BETTER_AUTH_URL: "http://localhost:3001",
		});
		expect(() => assertConfig(config)).not.toThrow();
	});
});

describe("attachment storage configuration", () => {
	const COMPLETE_STORAGE = {
		S3_ENDPOINT: "http://localhost:3900",
		S3_REGION: "garage",
		S3_BUCKET: "ticket-jobs-attachment-files",
		S3_ACCESS_KEY_ID: "GKabcdef",
		S3_SECRET_ACCESS_KEY: "a-secret-key",
	} as const;

	test("accepts a complete storage configuration", () => {
		const config = loadConfig({
			NODE_ENV: "test",
			...COMPLETE_STORAGE,
		});
		expect(config.storage).toEqual({
			endpoint: "http://localhost:3900",
			region: "garage",
			bucket: "ticket-jobs-attachment-files",
			accessKeyId: "GKabcdef",
			secretAccessKey: "a-secret-key",
		});
	});

	test("defaults the region to garage", () => {
		const config = loadConfig({
			NODE_ENV: "test",
			...COMPLETE_STORAGE,
			S3_REGION: "",
		});
		expect(config.storage?.region).toBe("garage");
	});

	test("reports a missing credential together with the other storage values", () => {
		expect(() =>
			loadConfig({
				NODE_ENV: "production",
				BETTER_AUTH_SECRET: "s",
				BETTER_AUTH_URL: "http://localhost:3001",
				S3_ENDPOINT: "http://localhost:3900",
				S3_BUCKET: "ticket-jobs-attachment-files",
				S3_SECRET_ACCESS_KEY: "a-secret-key",
			}),
		).toThrow(/S3_ACCESS_KEY_ID/);
	});

	test("reports every missing storage value at once", () => {
		try {
			loadConfig({
				NODE_ENV: "production",
				BETTER_AUTH_SECRET: "s",
				BETTER_AUTH_URL: "http://localhost:3001",
				S3_ENDPOINT: "http://localhost:3900",
			});
		} catch (error) {
			const failure = error as ConfigurationError;
			expect(failure.missing).toContain("S3_BUCKET");
			expect(failure.missing).toContain("S3_ACCESS_KEY_ID");
			expect(failure.missing).toContain("S3_SECRET_ACCESS_KEY");
			expect(failure.missing).not.toContain("S3_ENDPOINT");
		}
	});

	test("leaves storage unavailable when nothing is configured", () => {
		const config = loadConfig({ NODE_ENV: "test" });
		expect(config.storage).toBeNull();
	});

	test("rejects a non-positive upload limit", () => {
		for (const name of [
			"MES_UPLOAD_MAX_FILE_BYTES",
			"MES_UPLOAD_MAX_FILES_PER_REQUEST",
		]) {
			for (const value of ["0", "-1", "not-a-number"]) {
				expect(() => loadConfig({ NODE_ENV: "test", [name]: value })).toThrow(
					ConfigurationError,
				);
			}
		}
	});

	test("applies the documented upload defaults", () => {
		const config = loadConfig({ NODE_ENV: "test" });
		expect(config.uploadMaxFileBytes).toBe(25 * 1024 * 1024);
		expect(config.uploadMaxFilesPerRequest).toBe(20);
	});

	test("accepts a configured upload limit above the default", () => {
		const config = loadConfig({
			NODE_ENV: "test",
			MES_UPLOAD_MAX_FILE_BYTES: String(50 * 1024 * 1024),
			MES_UPLOAD_MAX_FILES_PER_REQUEST: "5",
		});
		expect(config.uploadMaxFileBytes).toBe(50 * 1024 * 1024);
		expect(config.uploadMaxFilesPerRequest).toBe(5);
	});

	test("refuses to start in production without storage", () => {
		const config = loadConfig({
			NODE_ENV: "production",
			BETTER_AUTH_SECRET: "test-only-secret-0123456789abcdef",
			BETTER_AUTH_URL: "http://localhost:3001",
		});
		expect(() => assertConfig(config)).toThrow(/S3_ENDPOINT/);
	});
});

describe("shopify commerce configuration", () => {
	const COMPLETE_SHOPIFY = {
		SHOPIFY_API_KEY: "api-key",
		SHOPIFY_API_SECRET: "api-secret",
		SHOPIFY_TOKEN_ENCRYPTION_KEY: "a".repeat(64),
	} as const;

	test("accepts a complete credentials group", () => {
		const config = loadConfig({ NODE_ENV: "test", ...COMPLETE_SHOPIFY });
		expect(config.shopify).toEqual({
			apiKey: "api-key",
			apiSecretKey: "api-secret",
			tokenEncryptionKey: "a".repeat(64),
			oauthCallbackUrl: null,
			scopes: "",
		});
	});

	test("carries configured OAuth scopes", () => {
		const config = loadConfig({
			NODE_ENV: "test",
			...COMPLETE_SHOPIFY,
			SHOPIFY_SCOPES: "read_orders,write_orders",
		});
		expect(config.shopify?.scopes).toBe("read_orders,write_orders");
	});

	test("keeps the module unconfigured when nothing is set", () => {
		const config = loadConfig({ NODE_ENV: "test" });
		expect(config.shopify).toBeNull();
	});

	test("accepts encryption-only manual-token settings in development and test", () => {
		for (const NODE_ENV of ["development", "test"] as const) {
			const config = loadConfig({
				NODE_ENV,
				BETTER_AUTH_SECRET: "development-secret",
				BETTER_AUTH_URL: "http://localhost:3001",
				SHOPIFY_TOKEN_ENCRYPTION_KEY: "a".repeat(64),
			});
			expect(config.shopify).toEqual({
				apiKey: null,
				apiSecretKey: null,
				tokenEncryptionKey: "a".repeat(64),
				oauthCallbackUrl: null,
				scopes: "",
			});
		}
	});

	test("retains partial development settings for method-specific errors", () => {
		const config = loadConfig({
			NODE_ENV: "development",
			BETTER_AUTH_SECRET: "development-secret",
			BETTER_AUTH_URL: "http://localhost:3001",
			SHOPIFY_API_KEY: "api-key",
			SHOPIFY_OAUTH_CALLBACK_URL:
				"https://dev-tunnel.example.com/api/v1/shoptify/oauth/callback",
		});
		expect(config.shopify?.apiKey).toBe("api-key");
		expect(config.shopify?.apiSecretKey).toBeNull();
		expect(config.shopify?.tokenEncryptionKey).toBeNull();
	});

	test("rejects malformed encryption keys in every runtime", () => {
		for (const NODE_ENV of ["development", "test", "production"] as const) {
			expect(() =>
				loadConfig({
					NODE_ENV,
					BETTER_AUTH_SECRET: "a-real-secret-that-is-long-enough",
					BETTER_AUTH_URL: "https://mes.example.com",
					SHOPIFY_TOKEN_ENCRYPTION_KEY: "not-a-valid-key",
				}),
			).toThrow(/64 hex characters/);
		}
	});

	test("reports every missing production credential at once", () => {
		let failure: ConfigurationError | null = null;
		try {
			loadConfig({
				NODE_ENV: "production",
				BETTER_AUTH_SECRET: "a-real-secret-that-is-long-enough",
				BETTER_AUTH_URL: "https://mes.example.com",
				SHOPIFY_API_KEY: "api-key",
			});
		} catch (error) {
			failure = error as ConfigurationError;
		}
		expect(failure).not.toBeNull();
		expect(failure?.missing).toContain("SHOPIFY_API_SECRET");
		expect(failure?.missing).toContain("SHOPIFY_TOKEN_ENCRYPTION_KEY");
		expect(failure?.missing).not.toContain("SHOPIFY_API_KEY");
	});

	test("defaults the rate-limit threshold and accepts an override", () => {
		const base = loadConfig({ NODE_ENV: "test", ...COMPLETE_SHOPIFY });
		expect(base.shopifyRateLimitThreshold).toBe(150);
		const tuned = loadConfig({
			NODE_ENV: "test",
			...COMPLETE_SHOPIFY,
			SHOPIFY_RATE_LIMIT_THRESHOLD: "250",
		});
		expect(tuned.shopifyRateLimitThreshold).toBe(250);
		expect(() =>
			loadConfig({
				NODE_ENV: "test",
				...COMPLETE_SHOPIFY,
				SHOPIFY_RATE_LIMIT_THRESHOLD: "0",
			}),
		).toThrow(ConfigurationError);
	});

	test("never writes the encryption key into an error message", () => {
		try {
			loadConfig({
				NODE_ENV: "production",
				BETTER_AUTH_SECRET: "s",
				BETTER_AUTH_URL: "http://localhost:3001",
				SHOPIFY_API_KEY: "api-key",
				SHOPIFY_API_SECRET: "api-secret",
			});
		} catch (error) {
			expect((error as Error).message).not.toContain("a".repeat(64));
		}
	});
});
