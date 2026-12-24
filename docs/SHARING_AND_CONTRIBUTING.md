# Sharing, Collaborating & Contributing

## 1. Share the public website

Share this URL with classmates:

https://14fuerza.github.io/Fuerza-Catorza/

Anyone with the link can browse published archive content. Sharing this website link does **not** give someone permission to edit the GitHub source code or manage the Supabase project.

## 2. Invite classmates to contribute photos

The current permission model has three application roles:

- **Visitor** — can browse published content; cannot upload or edit.
- **Contributor** — can upload photos to published albums and manage their own photo contributions.
- **Admin** — can manage albums, members, logos, site text, and collaborator roles.

Recommended process:

1. Ask each classmate to create an account using the website's Account button.
2. Have them confirm their email if email confirmation is enabled.
3. Sign in with an administrator account.
4. Open **Account → Manage Collaborator Roles**.
5. Change the classmate's role from `visitor` to `contributor`.
6. Ask them to sign out and sign in again if their permissions do not update immediately.

Do not share one administrator account or password with the class. Give each person their own account and the minimum role they need.

## 3. Add photos to the archive

For a contributor or admin:

1. Open the public website and sign in.
2. Open the intended album. If the album does not exist, ask an admin to create it first.
3. Select **Add photos**.
4. Select one or more JPG, PNG, or WEBP files.
5. Review the selected files, add captions if useful, then confirm the upload.
6. Wait for the upload confirmation before closing the page.

The website uploads the original photo file and stores a separate smaller preview for faster gallery loading. The current Storage limit is 20 MB per file. For very large photo collections, upload in smaller batches. Do not upload private images or photos of classmates without their permission.

## 4. Change the Generation 14 logo

Only an admin can change shared site logos.

1. Sign in with an admin account.
2. In the top navigation, select **Update crest** to change the small logo in the header.
3. To change the larger Generation 14 emblem in the hero section, use the **Change** control below its circular image frame.
4. Choose a JPG, PNG, or WEBP image with the emblem centered and enough clear space around its edges.
5. The image is fitted inside a circular frame; transparent PNG/WebP logos work especially well.
6. The new logo is stored in Supabase and shared with visitors.

The circular frame clips the visible image to a circle. Keep important lettering and crest details inside the central safe area so they are not cut off.

## 5. Collaborate on the source code

The public repository is:

https://github.com/14fuerza/Fuerza-Catorza

To give someone access to edit code:

1. The repository owner opens **Settings → Collaborators** on GitHub.
2. Invite the person's GitHub account.
3. Choose the appropriate repository permission. Use **Read** for viewing, **Write** for code contributions, and reserve **Admin** for trusted maintainers only.
4. Prefer branches and pull requests for changes instead of allowing everyone to push directly to `main`.

GitHub repository access is separate from website contributor permissions. A person can be a photo contributor without having permission to change the source code.

## 6. Important administration and safety notes

- Never share Supabase secret/service-role keys, database passwords, or OAuth client secrets in chat, public files, or the website.
- The publishable key in frontend configuration is designed for public use; database and Storage RLS policies must continue to enforce permissions.
- Keep a backup before major changes.
- Do not promote every classmate to admin. Contributor is sufficient for uploading photos.
- Google Sign-In is shown in the interface, but the Google provider still needs to be enabled and configured in Supabase and Google Cloud. Email/password sign-in can be used when that setup is not yet complete.
