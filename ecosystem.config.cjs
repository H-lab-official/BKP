module.exports = {
  apps: [
    {
      name: "seat-collab",
      script: "./backend/target/release/seat-collab-api",
      cwd: __dirname,
      interpreter: "none",
      autorestart: true,
      max_restarts: 10,
    },
  ],
};
