import type {
  IExecuteFunctions,
  INodeExecutionData,
  INodeProperties,
  INodeType,
  INodeTypeDescription,
  IHttpRequestMethods,
  IDataObject,
  JsonObject,
} from 'n8n-workflow';
import { NodeApiError, NodeConnectionTypes, NodeOperationError, sleep } from 'n8n-workflow';

// Sent on every request so FFHub can tell this node apart from n8n's generic
// HTTP Request node (which sends "n8n"). Bump together with package.json.
const USER_AGENT = 'n8n-nodes-ffhub/1.1.0';

const PAGE_SIZE = 100;
const API_DEFAULT_LIMIT = 20;
const DEFAULT_INTERVAL = 5;
const DEFAULT_TIMEOUT = 600;
const MAX_TIMEOUT = 3600;

const listFilters = {
  displayName: 'Filters',
  name: 'filters',
  type: 'collection',
  placeholder: 'Add Filter',
  default: {},
} as const;

const statusFilter: INodeProperties = {
  displayName: 'Status',
  name: 'status',
  type: 'options',
  options: [
    { name: 'All', value: '' },
    { name: 'Failed', value: 'failed' },
    { name: 'Pending', value: 'pending' },
    { name: 'Running', value: 'running' },
    { name: 'Succeeded', value: 'succeeded' },
  ],
  default: '',
  description: 'Filter by task status',
};

const waitFields: INodeProperties[] = [
  {
    displayName: 'Polling Interval (Seconds)',
    name: 'pollingInterval',
    type: 'number',
    typeOptions: { minValue: 1 },
    default: DEFAULT_INTERVAL,
    description: 'How often to check task status',
  },
  {
    displayName: 'Timeout (Seconds)',
    name: 'timeout',
    type: 'number',
    typeOptions: { minValue: 1, maxValue: MAX_TIMEOUT },
    default: DEFAULT_TIMEOUT,
    description: 'Maximum time to wait for task completion',
  },
];

// Early n8n 1.x releases use 'main' but do not export NodeConnectionTypes.
const mainConnection = NodeConnectionTypes?.Main ?? 'main';

export class FfHub implements INodeType {
  description: INodeTypeDescription = {
    displayName: 'FFHub',
    name: 'ffHub',
    icon: 'file:ffhub.svg',
    group: ['transform'],
    version: [1, 2],
    subtitle: '={{$parameter["operation"]}}',
    description: 'FFHub - Cloud FFmpeg transcoding service',
    defaults: {
      name: 'FFHub',
    },
    usableAsTool: true,
    inputs: [mainConnection],
    outputs: [mainConnection],
    credentials: [
      {
        name: 'ffhubApi',
        required: true,
      },
    ],
    properties: [
      // 操作选择
      {
        displayName: 'Operation',
        name: 'operation',
        type: 'options',
        noDataExpression: true,
        options: [
          {
            name: 'Create Task',
            value: 'createTask',
            description: 'Create a new FFmpeg transcoding task',
            action: 'Create a transcoding task',
          },
          {
            name: 'Get Task',
            value: 'getTask',
            description: 'Get task status and result',
            action: 'Get task status',
          },
          {
            name: 'List Tasks',
            value: 'listTasks',
            description: 'List all tasks',
            action: 'List all tasks',
          },
          {
            name: 'Wait for Completion',
            value: 'waitForCompletion',
            description: 'Wait until task completes or fails',
            action: 'Wait for task completion',
          },
        ],
        default: 'createTask',
      },

      // ========== Create Task 参数 ==========
      {
        displayName: 'FFmpeg Command',
        name: 'command',
        type: 'string',
        typeOptions: {
          rows: 4,
        },
        default: '',
        required: true,
        displayOptions: {
          show: {
            operation: ['createTask'],
          },
        },
        placeholder: 'ffmpeg -i https://example.com/video.mp4 -c:v libx264 output.mp4',
        description: 'Full FFmpeg command. Input files must be accessible URLs.',
      },
      {
        displayName: 'Options',
        name: 'options',
        type: 'collection',
        placeholder: 'Add Option',
        default: {},
        displayOptions: {
          show: {
            operation: ['createTask'],
          },
        },
        options: [
          {
            displayName: 'Webhook URL',
            name: 'webhook',
            type: 'string',
            default: '',
            description: 'URL to receive a callback when task completes',
          },
          {
            displayName: 'Include Metadata',
            name: 'withMetadata',
            type: 'boolean',
            default: false,
            description: 'Whether to include ffprobe metadata for output files',
          },
        ],
      },

      // ========== Get Task 参数 ==========
      {
        displayName: 'Task ID',
        name: 'taskId',
        type: 'string',
        default: '',
        required: true,
        displayOptions: {
          show: {
            operation: ['getTask', 'waitForCompletion'],
          },
        },
        description: 'The ID of the task to retrieve',
      },

      // ========== Wait for Completion 参数 ==========
      ...waitFields.map((field) => ({
        ...field,
        displayOptions: { show: { operation: ['waitForCompletion'], '@version': [1] } },
      })),
      {
        displayName: 'Options',
        name: 'options',
        type: 'collection',
        placeholder: 'Add Option',
        default: {},
        displayOptions: { show: { operation: ['waitForCompletion'], '@version': [2] } },
        options: waitFields,
      },

      // ========== List Tasks 参数 ==========
      {
        displayName: 'Return All',
        name: 'returnAll',
        type: 'boolean',
        default: false,
        displayOptions: { show: { operation: ['listTasks'], '@version': [2] } },
        description: 'Whether to return all results or only up to a given limit',
      },
      {
        displayName: 'Limit',
        name: 'limit',
        type: 'number',
        typeOptions: { minValue: 1 },
        default: 50,
        displayOptions: {
          show: { operation: ['listTasks'], '@version': [2], returnAll: [false] },
        },
        description: 'Max number of results to return',
      },
      {
        ...listFilters,
        displayOptions: { show: { operation: ['listTasks'], '@version': [2] } },
        options: [statusFilter],
      },
      {
        ...listFilters,
        displayOptions: { show: { operation: ['listTasks'], '@version': [1] } },
        options: [
          statusFilter,
          {
            displayName: 'Limit',
            name: 'limit',
            type: 'number',
            typeOptions: { minValue: 1, maxValue: PAGE_SIZE },
            default: 50,
            description: 'Max number of results to return',
          },
          {
            displayName: 'Offset',
            name: 'offset',
            type: 'number',
            default: 0,
            description: 'Number of tasks to skip',
          },
        ],
      },
    ],
  };

  async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
    const items = this.getInputData();
    const returnData: INodeExecutionData[] = [];
    const credentials = await this.getCredentials('ffhubApi');
    const baseUrl = credentials.baseUrl as string;
    const isV1 = this.getNode().typeVersion === 1;

    for (let i = 0; i < items.length; i++) {
      try {
        const operation = this.getNodeParameter('operation', i) as string;
        let responseData: IDataObject = {};

        if (operation === 'createTask') {
          // 创建转码任务
          const command = this.getNodeParameter('command', i) as string;
          const options = this.getNodeParameter('options', i, {}) as {
            webhook?: string;
            withMetadata?: boolean;
          };

          responseData = await this.helpers.httpRequestWithAuthentication.call(
            this,
            'ffhubApi',
            {
              method: 'POST' as IHttpRequestMethods,
              url: `${baseUrl}/tasks`,
              body: {
                command,
                webhook: options.webhook || undefined,
                with_metadata: options.withMetadata || false,
              },
              headers: { 'User-Agent': USER_AGENT },
              json: true,
            },
          );
        } else if (operation === 'getTask') {
          // 获取任务状态
          const taskId = this.getNodeParameter('taskId', i) as string;

          responseData = await this.helpers.httpRequestWithAuthentication.call(
            this,
            'ffhubApi',
            {
              method: 'GET' as IHttpRequestMethods,
              url: `${baseUrl}/tasks/${taskId}`,
              headers: { 'User-Agent': USER_AGENT },
              json: true,
            },
          );
        } else if (operation === 'waitForCompletion') {
          // 等待任务完成
          const taskId = this.getNodeParameter('taskId', i) as string;
          const options = isV1
            ? {
                pollingInterval: this.getNodeParameter('pollingInterval', i) as number,
                timeout: this.getNodeParameter('timeout', i) as number,
              }
            : (this.getNodeParameter('options', i, {}) as { pollingInterval?: number; timeout?: number });
          const { pollingInterval = DEFAULT_INTERVAL, timeout = DEFAULT_TIMEOUT } = options;
          if (!Number.isFinite(pollingInterval) || pollingInterval < 1) {
            throw new NodeOperationError(this.getNode(), 'Polling Interval must be at least 1 second', { itemIndex: i });
          }
          if (!Number.isFinite(timeout) || timeout < 1 || timeout > MAX_TIMEOUT) {
            throw new NodeOperationError(this.getNode(), `Timeout must be between 1 and ${MAX_TIMEOUT} seconds`, { itemIndex: i });
          }

          const deadline = Date.now() + timeout * 1000;
          while (true) {
            const remaining = deadline - Date.now();
            if (remaining <= 0) {
              throw new NodeOperationError(this.getNode(), `Task did not complete within ${timeout} seconds`, { itemIndex: i });
            }
            responseData = await this.helpers.httpRequestWithAuthentication.call(
              this,
              'ffhubApi',
              {
                method: 'GET' as IHttpRequestMethods,
                url: `${baseUrl}/tasks/${taskId}`,
                headers: { 'User-Agent': USER_AGENT },
                timeout: remaining,
                json: true,
              },
            );

            const status = responseData.status as string;

            // Terminal states: backend uses 'succeeded' since v2, older builds
            // returned 'completed'. Accept both so the loop never hangs.
            if (status === 'succeeded' || status === 'completed' || status === 'failed') {
              break;
            }

            await sleep(Math.min(pollingInterval * 1000, Math.max(0, deadline - Date.now())));
          }
        } else if (operation === 'listTasks') {
          // 获取任务列表
          const filters = this.getNodeParameter('filters', i, {}) as {
            status?: string;
            limit?: number;
            offset?: number;
          };

          const returnAll = !isV1 && (this.getNodeParameter('returnAll', i) as boolean);
          let limit = filters.limit ?? API_DEFAULT_LIMIT;
          if (!isV1 && !returnAll) {
            limit = this.getNodeParameter('limit', i) as number;
          }
          if (!returnAll && (!Number.isSafeInteger(limit) || limit < 1)) {
            throw new NodeOperationError(this.getNode(), 'Limit must be a positive integer', { itemIndex: i });
          }

          const tasks: IDataObject[] = [];
          let offset = isV1 ? filters.offset ?? 0 : 0;
          let total: number;
          do {
            const pageSize = returnAll ? PAGE_SIZE : Math.min(PAGE_SIZE, limit - tasks.length);
            const page: { tasks: IDataObject[]; total: number } = await this.helpers.httpRequestWithAuthentication.call(
              this, 'ffhubApi', {
                method: 'GET',
                url: `${baseUrl}/tasks`,
                qs: { limit: pageSize, offset, ...(filters.status ? { status: filters.status } : {}) },
                headers: { 'User-Agent': USER_AGENT },
                json: true,
              },
            );
            tasks.push(...page.tasks);
            total = page.total;
            offset += page.tasks.length;
            if (page.tasks.length === 0 || offset >= total) break;
          } while (returnAll || tasks.length < limit);
          responseData = { tasks, total };
        }

        returnData.push({ json: responseData, pairedItem: { item: i } });
      } catch (error) {
        if (this.continueOnFail()) {
          returnData.push({ json: { error: (error as Error).message }, pairedItem: { item: i } });
          continue;
        }
        throw error instanceof NodeApiError || error instanceof NodeOperationError
          ? error
          : new NodeApiError(this.getNode(), error as JsonObject, { itemIndex: i });
      }
    }

    return [returnData];
  }
}
