import type { Request, Response } from 'express';
import { renderGroupSplitBreakdownHtml } from './group-breakdown-page.service';

export async function getGroupSplitBreakdownPage(
  req: Request,
  res: Response,
): Promise<void> {
  const token = req.params.token ?? '';
  const { html, status } = await renderGroupSplitBreakdownHtml(token);
  res
    .status(status)
    .type('html')
    .setHeader('Cache-Control', 'private, no-store')
    .send(html);
}
