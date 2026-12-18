import nextEnv from "@next/env";

// 在数据库和网关初始化之前，按网页相同的优先级加载配置。外部注入的代理和凭据优先。
nextEnv.loadEnvConfig(process.cwd(), process.env.NODE_ENV === "development");
