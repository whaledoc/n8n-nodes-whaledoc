# WhaleDoc for n8n

An n8n community node that generates documents from your [WhaleDoc](https://whaledoc.io) templates and starts workflows
when documents are ready.

WhaleDoc fills in your template, a DOCX (Microsoft Word) or ODT (OpenDocument Text) file, with your data. You get back a
PDF, PDF/A, DOCX, ODT or HTML file. You write the template in your word processor, with placeholders such as `{{customer.name}}`.

- [Installation](#installation)
- [Credentials](#credentials)
- [Nodes](#nodes)
- [Example workflows](#example-workflows)
- [Good to know](#good-to-know)
- [Compatibility](#compatibility)
- [Resources](#resources)

## Installation

In n8n, open **Settings**, **Community nodes** and choose **Install**. Enter `n8n-nodes-whaledoc` and install it. The
[n8n guide](https://docs.n8n.io/integrations/community-nodes/installation/) has the details.

Since version 3, n8n installs only verified nodes unless you set the environment variable
`N8N_UNVERIFIED_PACKAGES_ENABLED` to `true`. This package isn't verified yet.

## Credentials

You need a WhaleDoc account and an API key.

1. In WhaleDoc, open **Settings**, **Integrations** and choose **Connect** on n8n. Copy the key.
2. In n8n, create a **WhaleDoc API** credential and paste the key in **API Key**.
3. n8n tests the key when you save it.

A key belongs to one workspace, and your documents go there. Create one credential for each workspace you use. You can
revoke a key in WhaleDoc at any time.

## Nodes

### WhaleDoc

**Generate Document** makes one document for each item that comes in.

| Setting                  | What it does                                                                |
| ------------------------ | --------------------------------------------------------------------------- |
| Template                 | The published template to use. Choose it from the list or enter its ID.     |
| Fields                   | One field for each placeholder in the template.                             |
| File Format              | PDF, PDF/A, DOCX (Microsoft Word), ODT (OpenDocument Text) or HTML.         |
| File Name                | Optional. The document's name without the ending.                           |
| Put Output File in Field | Optional. The binary field that gets the file, `data` unless you change it. |

The item that comes out has the file as binary data, ready for an email or a storage node, and these values:

```json
{
	"documentId": "01a17faf-df4e-7364-9c1e-5b2a8d0f4e21",
	"jobId": "01a17faf-df4d-7b02-8f3a-6c1d2e9b7a40",
	"filename": "Offer John Doe.pdf",
	"downloadUrl": "https://api.whaledoc.io/...",
	"expiresAt": "2026-12-06T14:30:00Z"
}
```

Anyone with the download link can open the document until it expires.

What the fields take:

| Placeholder      | What to fill in                                                                  |
| ---------------- | -------------------------------------------------------------------------------- |
| Text             | Any text.                                                                        |
| Number           | `1234.50`, with a point and without spaces or commas.                            |
| Date             | A date. One with a time gets its day in the time zone of the workflow.           |
| Date and time    | A date with a time. It is shown in the time zone of the workflow.                |
| Yes or no        | `true` or `false`.                                                               |
| List             | JSON, such as `[{"name": "Desk", "amount": 2}]`, or the list of an earlier node. |
| Names and values | JSON, such as `{"Color": "Blue"}`.                                               |
| Picture          | A link that starts with `https://` and is open to the internet.                  |

### WhaleDoc Trigger

Starts a workflow when a job in your workspace ends, wherever the job was started.

| Setting   | What it does                                                                                      |
| --------- | ------------------------------------------------------------------------------------------------- |
| Event     | **Documents Ready**, when a job made at least one document, or **Job Failed**, when it made none. |
| Start For | Every template, or only one.                                                                      |
| Test With | Optional. What a test of this step gives you: example data, or the next event.                    |

A workflow starts once for each job. A job of up to 25 documents brings each one in `data.documents`, with a
download link for those that were made. A larger job brings the number of documents in `data.job.counts`, and `data.job.documentsUrl` is the
API address that lists them. `jobUrl` opens the job in WhaleDoc.

Your n8n must be open to the internet, or WhaleDoc can't reach it. The node checks that each event comes from WhaleDoc.

## Example workflows

**Send an offer when a deal is won**

1. The trigger of your CRM, for a deal that is won.
2. **WhaleDoc**, **Generate Document**: choose your offer template and map the customer's name and the price.
3. **Gmail** or **Send Email**: attach the binary field `data`.

**Save every report in cloud storage**

1. **WhaleDoc Trigger** with **Documents Ready**, for your report template.
2. **Split Out** on `data.documents`.
3. **Filter**: keep the documents whose `status` is `SUCCEEDED`.
4. **HTTP Request** to `downloadUrl`, with **File** as the response format.
5. **Google Drive** or **S3**: upload the file.

**Tell the team when a job fails**

1. **WhaleDoc Trigger** with **Job Failed**.
2. **Slack**: send the reason and `jobUrl`.

## Good to know

- **Documents count toward your plan** like any other document you make in WhaleDoc. Tests of the **WhaleDoc** node in
  the n8n editor make real documents too.
- **Retries don't make a second document.** When n8n tries a step again, or you retry a failed execution within 24
  hours, you get the documents that were already made. If the values changed since, the retry fails, and you start the workflow again
  instead. A new execution makes new documents.
- **The node waits when WhaleDoc is busy**, for up to two minutes for each item.
- **An event can arrive more than once.** This is rare. If a second run would do harm, add a **Remove Duplicates** node
  on the event's `id`.
- **Avoid loops.** A workflow that starts on **Documents Ready** and also makes a document starts itself again. Set
  **Start For** to one template, and make the document from a different one.
- **A test with example data that keeps waiting** means that n8n can't reach its own webhook address. Check the address under
  **Webhook URLs** in the node.
- **After a template gets new fields**, open the step and refresh the list under **Fields**.

## Compatibility

Tested with n8n 3.6 and 2.50. It needs no other packages.

## Resources

- [WhaleDoc for n8n](https://docs.whaledoc.io/integrations/n8n/)
- [WhaleDoc documentation](https://docs.whaledoc.io)
- [n8n community nodes](https://docs.n8n.io/integrations/#community-nodes)

Questions? Write to support@whaledoc.io or open an issue.

## License

[MIT](LICENSE.md)
