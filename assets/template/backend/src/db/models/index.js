import { auditEventSchema } from './auditEvent.js';
import { authTokenSchema } from './authToken.js';
import { globalImageSchema } from './globalImage.js';
import { languageSchema } from './language.js';
import { settingSchema } from './setting.js';
import { siteNoticeSchema } from './siteNotice.js';
import { uiTextSchema } from './uiText.js';
import { userSchema } from './user.js';

/** Models are registered on the explicit connection, never on mongoose's default. */
export function registerModels(connection) {
  return {
    User: connection.model('User', userSchema),
    GlobalImage: connection.model('GlobalImage', globalImageSchema),
    SiteNotice: connection.model('SiteNotice', siteNoticeSchema),
    AuthToken: connection.model('AuthToken', authTokenSchema),
    AuditEvent: connection.model('AuditEvent', auditEventSchema),
    Language: connection.model('Language', languageSchema),
    UiText: connection.model('UiText', uiTextSchema),
    Setting: connection.model('Setting', settingSchema),
  };
}
