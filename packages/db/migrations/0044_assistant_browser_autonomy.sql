-- postdot:common
ALTER TABLE assistant_channel_instructions
    ADD COLUMN autonomy_mode text NOT NULL DEFAULT 'confirm';

ALTER TABLE assistant_channel_instructions
    ADD COLUMN allowed_domains_json text NOT NULL DEFAULT '[]';
