# Putting Content OS in the Microsoft Store

Free for an individual, and Windows shows no warning for apps from the Store. Microsoft signs the package after it accepts it.

1. Open https://storedeveloper.microsoft.com and register as an **individual**. It is free; Microsoft checks a government ID and a selfie on your phone.
2. In Partner Center, make a new **MSIX or PWA app** and reserve a name. "Content OS" may be taken.
3. Open **Product identity** there. In this GitHub repository, under Settings, Secrets and variables, Actions, **Variables**, add:

   | Variable | Value from Partner Center |
   | - | - |
   | `COS_STORE_IDENTITY` | Package/Identity/Name |
   | `COS_STORE_PUBLISHER` | Package/Identity/Publisher (starts with `CN=`) |
   | `COS_STORE_PUBLISHER_NAME` | Package/Properties/PublisherDisplayName |
   | `COS_STORE_NAME` | the name you reserved |

4. Run the **Desktop app** workflow (Actions, Desktop app, Run workflow) and download `content-os-store-package`. Unzip it and upload the `.appx` file to the submission.
5. Fill in the listing:
   - **Privacy policy:** https://github.com/spideyyy-man/Auto-Post/blob/cloud-saas-migration/docs/privacy.md
   - **Why it needs runFullTrust:** "Content OS is a desktop (Win32, Electron) app packaged as MSIX. It keeps the user's files on their computer and runs a local service for its own window."
   - **First line of the description:** "To post, you connect your own accounts, directly or through the separate services Uplika or Buffer."
   - **AI:** say that it has optional AI writing help with the user's own AI account.
   - **Notes for the tester:** everything except posting works without an account. Give them a test account if they ask for one.
   - Do not use the logos of LinkedIn, WhatsApp or other platforms in the pictures.
6. Every new version needs a higher `version` in `desktop/package.json` and a new submission.

The Store version leaves out WhatsApp, because that connection is unofficial and could get the app refused. The free download has it.
Its data is kept apart from the free download's, and removing the app deletes it: move your work with Download backup and Restore.
After a Store update, copy the setup for Claude again if it stops answering.
