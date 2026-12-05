-- Accounts whose credentials are public: they may only use organizations they were added to.
ALTER TABLE users ADD COLUMN is_demo boolean NOT NULL DEFAULT false;
