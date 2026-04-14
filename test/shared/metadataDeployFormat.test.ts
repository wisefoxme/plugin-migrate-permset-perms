import { expect } from 'chai';

import { formatMetadataDeployFailure, formatMetadataRetrieveFailure } from '../../src/shared/metadataDeployFormat.js';

describe('metadataDeployFormat', () => {
  it('formatMetadataDeployFailure surfaces details.componentFailures when status is Failed', () => {
    const msg = formatMetadataDeployFailure({
      success: false,
      status: 'Failed',
      errorMessage: '',
      details: {
        componentFailures: {
          componentType: 'Layout',
          fullName: 'Account-Account Layout',
          problem: 'Field Name must be editable on the page layout.',
        },
      },
    });
    expect(msg).to.include('Field Name must be editable');
    expect(msg).to.include('Account-Account Layout');
  });

  it('formatMetadataDeployFailure joins multiple componentFailures', () => {
    const msg = formatMetadataDeployFailure({
      status: 'Failed',
      details: {
        componentFailures: [
          { componentType: 'Layout', fullName: 'A', problem: 'first' },
          { componentType: 'Layout', fullName: 'B', problem: 'second' },
        ],
      },
    });
    expect(msg).to.include('first');
    expect(msg).to.include('second');
  });

  it('formatMetadataDeployFailure prefers errorMessage when set', () => {
    const msg = formatMetadataDeployFailure({
      status: 'Failed',
      errorMessage: 'Top-level API error',
      details: { componentFailures: { problem: 'nested' } },
    });
    expect(msg).to.include('Top-level API error');
    expect(msg).to.include('nested');
  });

  it('formatMetadataDeployFailure explains empty Failed payload', () => {
    const msg = formatMetadataDeployFailure({ success: false, status: 'Failed' });
    expect(msg).to.include('Deployment Status');
  });

  it('formatMetadataRetrieveFailure aggregates messages and details', () => {
    const msg = formatMetadataRetrieveFailure({
      success: false,
      status: 'Failed',
      messages: [{ problem: 'bad retrieve' }],
      details: {
        componentFailures: { componentType: 'Layout', fullName: 'X', problem: 'detail problem' },
      },
    });
    expect(msg).to.include('bad retrieve');
    expect(msg).to.include('detail problem');
  });
});
